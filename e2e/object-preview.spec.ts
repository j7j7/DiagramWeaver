import { expect, test, type Locator } from "@playwright/test";

async function checkPreview(container: Locator, size: number) {
  const image = container.locator('img[src^="data:image/svg+xml"]');
  await expect(image).toBeVisible();
  await expect(container.locator("#preview-marker")).toHaveCount(0);
  await expect(image).toHaveCSS("width", `${size}px`);
  await expect(image).toHaveCSS("height", `${size}px`);
  const pixel = await image.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const context = document.createElement("canvas").getContext("2d")!;
    context.drawImage(img, 0, 0, 24, 24);
    return Array.from(context.getImageData(12, 12, 1, 1).data);
  });
  expect(pixel).toEqual([32, 96, 160, 255]);
}

test("imported and restored object thumbnails render as isolated images in both library views", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
  await page.goto("/");
  await page.getByLabel("Close Diagram 1").waitFor();
  const node = { id: "n", type: "generic.object.rectangle", x: 0, y: 0 };
  const object = {
    id: "example", name: "Example template", createdAt: 1, updatedAt: 1,
    iconSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><title>示例</title>' +
      '<rect id="preview-marker" width="48" height="48" fill="#2060a0"/></svg>',
    template: { nodes: [node], connections: [], width: 80, height: 80 },
  };
  const diagram = {
    nodes: [{ ...node, userDefinedObjectId: object.id }], connections: [],
    userDefinedObjects: { [object.id]: object },
  };
  await page.locator('input[type=file][accept^=".json"]').first().setInputFiles({
    name: "example.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(diagram)),
  });
  await page.getByLabel("Close example").waitFor();
  await page.locator('[data-tutorial-id="edit-menu"]').click();
  await page.getByRole("menuitem", { name: /Manage user-defined objects/ }).click();
  await checkPreview(page.getByRole("dialog").getByRole("listitem").filter({ hasText: object.name }), 32);

  await page.reload();
  const panel = page.locator(".dw-resource-browser-scroll");
  await panel.getByText("User-Defined", { exact: true }).click();
  await checkPreview(panel.getByText(object.name, { exact: true }).locator(".."), 24);
});
