import { expect, test, type Locator, type Page } from "@playwright/test";
import type { DiagramNodeData } from "@/lib/types";

async function openEditor(page: Page, nodes: DiagramNodeData[]) {
  await page.addInitScript(nodes => {
    const tab = {
      id: "edit", name: "Edit", diagramData: { nodes, connections: [], groupings: [] },
      selectedItemIds: [], selectedItem: null, isConnectMode: false, jsonPanelOpen: false,
      canvasTransform: { x: 0, y: 0, k: 1 },
    };
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:tabs", JSON.stringify([tab]));
    localStorage.setItem("dw:activeTabId", tab.id);
  }, nodes);
  await page.goto("/");
  const canvas = page.getByTestId("editor-canvas");
  await canvas.locator('[data-node-id]').first().waitFor();
  await page.getByTitle("Fit to View", { exact: true }).first().click();
  await zoomOut(canvas);
  return canvas;
}

async function zoomOut(canvas: Locator) {
  const scale = () => canvas.locator("[data-diagram-layer]").evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  const before = await scale();
  await canvas.evaluate(el => el.dispatchEvent(new WheelEvent("wheel", { deltaY: 240, bubbles: true, cancelable: true })));
  await expect.poll(scale).toBeCloseTo(before * 0.9975 ** 240, 4);
  return scale();
}

async function drag(handle: Locator, dx: number, dy: number, startOffset = 0) {
  const mouse = handle.page().mouse;
  await expect(handle).toBeVisible();
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await mouse.move(x, y);
  await mouse.down();
  if (startOffset) await mouse.move(x + startOffset, y);
  await mouse.move(x + startOffset + dx, y + dy, { steps: 8 });
  await mouse.up();
}

test("a selected node uses the new zoom for resizing and still connects to the intended target", async ({ page }) => {
  const box = { type: "generic.object.rounded-rectangle", width: 140, height: 100, y: 120 };
  const canvas = await openEditor(page, [{ ...box, id: "a", x: 100 }, { ...box, id: "b", x: 430 }]);
  const source = canvas.locator('[data-node-id="a"]');
  await source.click();
  const handle = source.locator('[data-handle="bottom-right"]');
  await expect(handle).toBeVisible();
  const k = await zoomOut(canvas);
  await drag(handle, 60 * k, 40 * k);
  await expect(source).toHaveCSS("width", "200px");
  await expect(source).toHaveCSS("height", "140px");
  await source.locator(".dw-connect-handle").click();
  await canvas.locator('[data-node-id="b"]').click();
  await expect(canvas.locator('[data-connection-id="a-b"]')).toHaveCount(1);
});

test("moving a selected line endpoint after zoom keeps the other end fixed", async ({ page }) => {
  const canvas = await openEditor(page, [{
    id: "line", type: "generic.object.line", x: 100, y: 100,
    startPos: { x: 100, y: 100 }, endPos: { x: 400, y: 200 },
  }]);
  const line = canvas.locator('[data-node-id="line"]');
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const handles = line.locator("[data-dw-line-vertex-handle]");
  await expect(handles).toHaveCount(2);
  const k = await zoomOut(canvas);
  const start = (await handles.first().boundingBox())!;
  const end = (await handles.last().boundingBox())!;
  // A line drag starts at the first pointer move beyond the 5px click threshold.
  await drag(handles.last(), 40 * k, 30 * k, 8);
  await expect.poll(async () => (await handles.last().boundingBox())!.x).toBeCloseTo(end.x + 40 * k, 1);
  expect((await handles.last().boundingBox())!.y).toBeCloseTo(end.y + 30 * k, 1);
  expect((await handles.first().boundingBox())!.x).toBeCloseTo(start.x, 1);
  expect((await handles.first().boundingBox())!.y).toBeCloseTo(start.y, 1);
});

test("timeline cards stay selectable and resizable across zoom changes", async ({ page }) => {
  const canvas = await openEditor(page, [{
    id: "road", type: "generic.object.timeline", x: 120, y: 240, width: 620, height: 10,
    startPos: { x: 120, y: 240 }, endPos: { x: 740, y: 240 },
    timelineEntries: [{ id: "one", label: "First", width: 160, height: 80, t: 0.25 }, { id: "two", label: "Second", t: 0.75 }],
  }]);
  const timeline = canvas.locator('[data-node-id="road"]').first();
  await timeline.getByText("First", { exact: true }).first().click();
  const handle = timeline.locator('[data-handle="bottom-right"]');
  await expect(handle).toHaveCount(1);
  const k = await zoomOut(canvas);
  const card = handle.locator("..");
  const width = (await card.boundingBox())!.width;
  await drag(handle, 60 * k, 30 * k);
  await expect.poll(async () => (await card.boundingBox())!.width).toBeCloseTo(width + 60 * k, 0);
  await timeline.getByText("Second", { exact: true }).first().click({ modifiers: ["Shift"] });
  await expect(handle).toHaveCount(2);
});

test("a vector point moves at the new scale without shifting another vertex", async ({ page }) => {
  const canvas = await openEditor(page, [{
    id: "vector", type: "generic.object.vector-path", x: 100, y: 100, width: 300, height: 200,
    backgroundStyle: "solid", backgroundColor: "#ff9000",
    vectorPath: { rings: [{ points: [
      { x: 0, y: 0 }, { x: 150, y: 30 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 },
    ] }] },
  }]);
  const vector = canvas.locator('[data-node-id="vector"]');
  await vector.click();
  const handles = vector.locator("[data-dw-line-vertex-handle]");
  await expect(handles).toHaveCount(5);
  const k = await zoomOut(canvas);
  const point = handles.nth(1);
  const before = (await point.boundingBox())!;
  const fixed = (await handles.nth(3).boundingBox())!;
  await drag(point, 50 * k, 20 * k, 8);
  await expect.poll(async () => (await point.boundingBox())!.x).toBeCloseTo(before.x + 50 * k, 1);
  expect((await point.boundingBox())!.y).toBeCloseTo(before.y + 20 * k, 1);
  expect((await handles.nth(3).boundingBox())!.x).toBeCloseTo(fixed.x, 1);
  expect((await handles.nth(3).boundingBox())!.y).toBeCloseTo(fixed.y, 1);
});
