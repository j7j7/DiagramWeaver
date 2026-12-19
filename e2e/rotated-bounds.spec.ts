import { expect, test } from "@playwright/test";
import { nodeBoundingBoxForFit, type PositionedNode } from "@/components/editor/canvas-constants";
import { computeViewportRenderCull } from "@/lib/viewport-culling";

const bar: PositionedNode = {
  id: "bar", type: "generic.object.rectangle", x: 200, y: 200,
  width: 1050, height: 60, sizeMode: "custom", rotation: 90,
};

test("fit and viewport bounds follow rotation around the centre without resizing the node", () => {
  expect(nodeBoundingBoxForFit({ ...bar, rotation: 0 })).toEqual({ minX: 200, minY: 200, maxX: 1250, maxY: 260 });
  expect(nodeBoundingBoxForFit(bar)).toEqual({ minX: 695, minY: -295, maxX: 755, maxY: 755 });
  const diagonal = nodeBoundingBoxForFit({ ...bar, rotation: -45 });
  const radius = (1050 + 60) * Math.SQRT1_2 / 2;
  expect(diagonal.minX).toBeCloseTo(725 - radius);
  expect(diagonal.maxY).toBeCloseTo(230 + radius);

  const cull = (x: number, y: number) => computeViewportRenderCull({
    nodesById: { bar }, zonesById: {}, connections: [],
    transform: { x: -x, y: -y, k: 1 }, viewportWidth: 120, viewportHeight: 120,
  }).visibleItemIds.has(bar.id);
  expect(cull(700, 650)).toBe(true);
  expect(cull(200, 200)).toBe(false);
  expect(bar).toMatchObject({ width: 1050, height: 60 });
});

for (const mode of ["editor", "viewer"]) {
  test(`${mode} fits a rotated rectangle and keeps its visible end mounted during pan`, async ({ page }) => {
    const data = { nodes: [{ ...bar, y: 700 }], connections: [], groupings: [] };
    if (mode === "editor") {
      await page.addInitScript(diagramData => {
        const tab = {
          id: "rotated", name: "Rotated", diagramData, selectedItemIds: [], selectedItem: null,
          isConnectMode: false, jsonPanelOpen: false, canvasTransform: { x: 0, y: 0, k: 1 },
        };
        localStorage.setItem("dw:tabs", JSON.stringify([tab]));
        localStorage.setItem("dw:activeTabId", tab.id);
        localStorage.setItem("dw:tutorial:completed:v1", "true");
        localStorage.setItem("dw:presentationThumbnailUpdates:enabled", "false");
      }, data);
      await page.goto("/");
    } else {
      await page.goto("/viewer/?json=" + encodeURIComponent(Buffer.from(JSON.stringify(data)).toString("base64")));
    }
    const canvas = mode === "editor" ? page.getByTestId("editor-canvas") : page.locator("#canvas-container");
    const node = canvas.locator('[data-node-id="bar"]');
    await expect(node).toBeVisible();
    if (mode === "editor") await page.getByTitle("Fit to View", { exact: true }).first().click();
    // Automatic slide fit and manual fit use 40px and 50px margins respectively.
    await expect.poll(async () => {
      const box = (await canvas.boundingBox())!;
      const rect = (await node.boundingBox())!;
      const top = rect.y - box.y;
      const bottom = box.height - top - rect.height;
      return Math.min(top, bottom);
    }, { timeout: 5000 }).toBeGreaterThan(38);
    const box = (await canvas.boundingBox())!;
    const before = (await node.boundingBox())!;
    const x = box.x + box.width * 0.68;
    const y = box.y + box.height * 0.15;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(x, y + box.height * 0.72, { steps: 16 });
    await page.mouse.up({ button: "right" });
    // The unrotated box has moved below the canvas. The rotated top is still on screen.
    await expect(node).toBeVisible({ timeout: 3000 });
    const after = (await node.boundingBox())!;
    expect(after.y - before.y).toBeGreaterThan(box.height * 0.6);
    expect(after.y).toBeLessThan(box.y + box.height);
  });
}
