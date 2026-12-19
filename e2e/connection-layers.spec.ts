import { expect, test, type Locator } from "@playwright/test";
import { connectionEntriesForLayer } from "@/lib/connection-order-utils";
import type { DiagramData } from "@/lib/types";
import { encodeViewerJson } from "@/lib/viewer-url";

const box = (id: string, x: number, y: number) => ({
  id, x, y, width: 118, height: 78, label: id, freeflow: true, type: "generic.object.rounded-rectangle",
});

const diagram: DiagramData = {
  nodes: [box("hub", 60, 230), box("top", 475, 65), box("middle", 500, 230), box("low", 460, 410)],
  connections: [
    { id: "bottom", from: "hub", to: "low", fromPreferredExit: "right", toPreferredEntry: "left", text: "Lower", style: "bezier" },
    { id: "upper", from: "hub", to: "top", fromPreferredExit: "right", toPreferredEntry: "left", text: "Upper", style: "bezier" },
    { id: "center", from: "hub", to: "middle", fromPreferredExit: "right", toPreferredEntry: "left", text: "Center", style: "orthogonal" },
    { id: "parallel", from: "hub", to: "middle", fromPreferredExit: "bottom", toPreferredEntry: "bottom", style: "orthogonal", waypoints: [{ x: 300, y: 348 }] },
  ],
};

test("a layer reads only its own connections in diagram order, retaining original indices", () => {
  const { connections } = diagram;
  const reads: string[] = [];
  const tracked = new Proxy(connections, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads.push(key);
      return Reflect.get(target, key, receiver);
    },
  });
  expect(connectionEntriesForLayer(tracked, new Set([3, 1]))).toEqual([
    { edge: connections[1], index: 1 }, { edge: connections[3], index: 3 },
  ]);
  expect(reads.sort()).toEqual(["1", "3"]);
  expect(connectionEntriesForLayer(undefined)).toEqual([]);
  expect(connectionEntriesForLayer(connections, new Set())).toEqual([]);
  expect(connectionEntriesForLayer(connections, new Set([5]))).toEqual([]);
  expect(connectionEntriesForLayer(connections)).toEqual(connections.map((edge, index) => ({ edge, index })));
});

function paths(canvas: Locator) {
  return canvas.evaluate(root => Array.from(root.querySelectorAll("svg g[data-connection-id]"), group => ({
    id: group.getAttribute("data-connection-id"),
    layer: group.closest("svg")!.style.zIndex,
    d: group.querySelector("path[stroke=transparent]")!.getAttribute("d"),
  })));
}

for (const behind of [false, true]) {
  test(`editor and viewer preserve shared anchors and parallel lines with connections behind nodes ${behind}`, async ({ page }) => {
    await page.addInitScript(({ diagram, behind }) => {
      localStorage.setItem("dw:tutorial:completed:v1", "true");
      localStorage.setItem("dw:connectionsBehindNodes:enabled", String(behind));
      localStorage.setItem("dw:animationConnections:enabled", "false");
      localStorage.setItem("dw:tabs", JSON.stringify([{
        id: "doc", name: "Layers", diagramData: diagram, selectedItemIds: [], selectedItem: null,
        isConnectMode: false, jsonPanelOpen: false, canvasTransform: { x: 0, y: 0, k: 1 },
      }]));
      localStorage.setItem("dw:activeTabId", "doc");
    }, { diagram, behind });
    await page.goto("/");
    const canvas = page.getByTestId("editor-canvas");
    const order = behind
      ? ["hub-low", "hub-top", "hub-middle", "hub-middle"]
      : ["hub-top", "hub-middle", "hub-middle", "hub-low"];
    await expect.poll(async () => (await paths(canvas)).map(p => p.id)).toEqual(order);
    const initial = await paths(canvas);
    expect(new Set(initial.map(p => p.layer)).size).toBe(behind ? 1 : 3);
    // Both curves share the same side of the hub with the orthogonal line in another slot.
    expect(initial.find(p => p.id === "hub-top")?.d).toMatch(/^M 178 249\.5 C/);
    expect(initial.find(p => p.id === "hub-low")?.d).toMatch(/^M 178 288\.5 C/);
    const parallel = initial.filter(p => p.id === "hub-middle");
    expect(parallel[0].d).not.toEqual(parallel[1].d);
    for (const text of ["Upper", "Lower", "Center"]) await expect(canvas).toContainText(text);

    const line = canvas.locator('[data-connection-id="hub-middle"]').first();
    await line.dispatchEvent("click", { bubbles: true, clientX: 500, clientY: 350 });
    await expect(canvas.locator("[data-dw-connection-toolbar]")).toHaveCount(1);

    const { encoded } = encodeViewerJson(JSON.stringify(diagram));
    await page.goto("/viewer/?json=" + encodeURIComponent(encoded));
    const viewer = page.locator("#canvas-container");
    await expect.poll(() => paths(viewer)).toEqual(initial);
    await expect(viewer.locator("[data-dw-connection-toolbar]")).toHaveCount(0);
  });
}
