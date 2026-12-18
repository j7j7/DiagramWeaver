import { expect, test } from "@playwright/test";
import { DROP_POSITIONS, EditorPage } from "./helpers/editor-page";
import { PALETTE } from "./helpers/palette-items";
import { PerfLogger } from "./helpers/perf-logger";

for (const delay of [100, 650]) {
  test(`an edit ${delay} ms after undo creates a new undo and redo branch`, async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
    const editor = new EditorPage(page, new PerfLogger(testInfo.outputDir, "undo", {}));
    await editor.gotoEditor();
    const mod = await page.evaluate(() => navigator.userAgent.toUpperCase().includes("MAC") ? "Meta" : "Control");
    const undo = () => page.keyboard.press(`${mod}+z`);
    const redo = () => page.keyboard.press(`${mod}+Shift+z`);
    const nodes = editor.canvas().locator("[data-node-id]");
    await page.getByLabel("Close Diagram 1").waitFor();
    await page.waitForTimeout(700);
    await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
    // Let the 300 ms history debounce commit each independent edit.
    await page.waitForTimeout(700);
    const initial = await editor.getNodeIds();
    await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect2);
    await page.waitForTimeout(700);
    await undo();
    await expect(nodes).toHaveCount(1, { timeout: 3000 });
    await page.waitForTimeout(delay);
    await editor.dropViaMobileEvent(PALETTE.segmentedRectangle, DROP_POSITIONS.rect3);
    await page.waitForTimeout(700);
    const edited = await editor.getNodeIds();
    expect(edited).toHaveLength(2);
    await undo();
    await expect.poll(() => editor.getNodeIds(), { timeout: 3000 }).toEqual(initial);
    await redo();
    await expect.poll(() => editor.getNodeIds(), { timeout: 3000 }).toEqual(edited);
  });
}

test("a structural slide change still uses one undo and redo step", async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
  const editor = new EditorPage(page, new PerfLogger(testInfo.outputDir, "undo", {}));
  await editor.gotoEditor();
  const mod = await page.evaluate(() => navigator.userAgent.toUpperCase().includes("MAC") ? "Meta" : "Control");
  await page.getByRole("button", { name: "Duplicate slide", exact: true }).click();
  const duplicate = page.getByTitle("Slide 2", { exact: true });
  await expect(duplicate).toBeVisible();
  await page.waitForTimeout(700);
  await page.keyboard.press(`${mod}+z`);
  await expect(duplicate).toHaveCount(0, { timeout: 3000 });
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(duplicate).toBeVisible({ timeout: 3000 });
});

for (const delay of [150, 1800]) {
  test(`editing a duplicate after ${delay} ms takes exactly one undo step`, async ({ page }, info) => {
    await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
    const editor = new EditorPage(page, new PerfLogger(info.outputDir, "slide", {}));
    await editor.gotoEditor();
    const mod = await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta" : "Control");
    await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
    await page.waitForTimeout(700);
    const original = await editor.getNodeIds();
    await page.getByRole("button", { name: "Duplicate slide", exact: true }).click();
    const duplicate = page.getByTitle("Slide 2", { exact: true });
    await expect(duplicate).toBeVisible();
    await page.waitForTimeout(delay);
    await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect2);
    const edited = await editor.getNodeIds();
    expect(edited).toHaveLength(2);
    if (delay > 300) await page.waitForTimeout(750);
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(500);
    await expect(duplicate).toBeVisible({ timeout: 2000 });
    expect(await editor.getNodeIds()).toEqual(original);
    await page.keyboard.press(`${mod}+Shift+z`);
    await expect.poll(() => editor.getNodeIds()).toEqual(edited);
    await page.keyboard.press(`${mod}+z`);
    await page.keyboard.press(`${mod}+z`);
    await expect(duplicate).toHaveCount(0, { timeout: 2000 });
    await editor.dropViaMobileEvent(PALETTE.segmentedRectangle, DROP_POSITIONS.rect3);
    const branched = await editor.getNodeIds();
    if (delay > 300) await page.waitForTimeout(700);
    await page.keyboard.press(`${mod}+Shift+z`);
    await page.waitForTimeout(400);
    await expect(duplicate).toHaveCount(0, { timeout: 2000 });
    expect(await editor.getNodeIds()).toEqual(branched);
  });
}

test("a new slide discards redo for an undone canvas edit", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "redo", {}));
  await editor.gotoEditor();
  const mod = await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta" : "Control");
  await page.waitForTimeout(600);
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await page.waitForTimeout(700);
  await page.keyboard.press(`${mod}+z`);
  await expect(editor.canvas().locator("[data-node-id]")).toHaveCount(0);
  await page.getByRole("button", { name: "Duplicate slide", exact: true }).click();
  const duplicate = page.getByTitle("Slide 2", { exact: true });
  await expect(duplicate).toBeVisible();
  await page.waitForTimeout(600);
  await page.keyboard.press(`${mod}+Shift+z`);
  await page.waitForTimeout(400);
  await expect(duplicate).toBeVisible({ timeout: 2000 });
  expect(await editor.getNodeIds()).toHaveLength(0);
});
