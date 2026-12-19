import { expect, test, type Page } from "@playwright/test";
import { parseDiagramJsonSync } from "@/lib/diagram-json-import";
import { IMPORT_MAX_SUB_DIAGRAM_DEPTH } from "@/lib/import-json-limits";
import { collectAllIdsInDiagram, sanitizeImportedDiagram } from "@/lib/import-sanitize";
import { importMermaidDiagram } from "@/lib/mermaid-to-diagram";
import { detectMermaidDiagramType } from "@/lib/mermaid-parser";
import { mindmapValidDirectChildIds } from "@/lib/mindmap-layout";
import type { DiagramData } from "@/lib/types";

const box = { id: "inside", type: "generic.object.rectangle", x: 200, y: 200, label: "Original" };
const definition = {
  id: "item", name: "Item", iconSvg: "<svg/>", createdAt: 1, updatedAt: 1,
  template: { nodes: [box], connections: [], width: 120, height: 80 },
};

test("nested imports preserve settings, object definitions and mind-map relationships", () => {
  const type = "generic.object.mind-map-node";
  const settings = {
    canvasGuideLines: [{ id: "g", orientation: "vertical", position: 120 }],
    canvasBackgroundColor: "#aa2233", globalProperties: { name: "Hello" },
    userDefinedObjects: { item: definition },
  };
  const source = parseDiagramJsonSync({
    ...settings,
    nodes: [{ ...box, subDiagramId: "sub" }], connections: [],
    subDiagrams: { sub: {
      ...settings,
      nodes: [
        { id: "root", x: 10, y: 10, type, mindmapRootId: "root", mindmapChildIds: ["leaf"] },
        { id: "leaf", x: 240, y: 10, type, mindmapRootId: "root", mindmapParentId: "root", userDefinedObjectId: "item" },
      ],
      connections: [{ from: "root", to: "leaf", mindmapRole: "tree" }],
    } },
  });
  const result = sanitizeImportedDiagram(source, collectAllIdsInDiagram(source));
  const sub = result.subDiagrams![result.nodes[0].subDiagramId!];
  expect(result).toMatchObject(settings);
  expect(sub).toMatchObject(settings);
  const [root, leaf] = sub.nodes;
  expect(root.id).not.toBe("root");
  expect(leaf.id).not.toBe("leaf");
  expect(leaf.mindmapRootId).toBe(root.id);
  expect(mindmapValidDirectChildIds(root.id, sub.nodes)).toEqual([leaf.id]);
  expect(sub.connections[0]).toMatchObject({ from: root.id, to: leaf.id });
  expect(sub.userDefinedObjects![leaf.userDefinedObjectId!]).toMatchObject(definition);
});

for (const valid of ["flowchart TD\nA --> B", "classDiagram\nAnimal <|-- Cat", "sequenceDiagram\nAlice->>Bob: Ready"]) {
  test(`a partial ${valid.split("\n")[0]} import rejects the entire file`, async () => {
    const type = detectMermaidDiagramType(valid);
    await expect(importMermaidDiagram(valid + "\n???", type)).rejects.toThrow(/parse issues/);
    expect((await importMermaidDiagram(valid, type)).nodes.length).toBeGreaterThan(0);
  });
}

async function openSubDiagram(page: Page) {
  await page.addInitScript(box => {
    const tab = {
      id: "draft", name: "Draft", selectedItemIds: [], jsonPanelOpen: false,
      diagramData: {
        nodes: [{ ...box, id: "outer", subDiagramId: "sub" }], connections: [],
        subDiagrams: { sub: { nodes: [box], connections: [] } },
      },
    };
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:tabs", JSON.stringify([tab]));
    localStorage.setItem("dw:activeTabId", tab.id);
  }, box);
  await page.goto("/");
  const canvas = page.getByTestId("editor-canvas");
  await canvas.locator('[data-node-id="outer"]').dblclick();
  const original = canvas.locator('[data-node-id="inside"]');
  await expect(original).toBeVisible();
  return { input: page.locator('input[type=file][accept*=".mmd"]').last(), original };
}

test("a broken Mermaid message leaves an existing sub-diagram intact", async ({ page }) => {
  const { input, original } = await openSubDiagram(page);
  const file = { name: "sequence.mmd", mimeType: "text/plain" };
  const text = "sequenceDiagram\nAlice->>Bob: Ready";
  await input.setInputFiles({ ...file, buffer: Buffer.from(text + "\nBob->>") });
  await expect(page.getByText("Error importing diagram", { exact: true }).first()).toBeVisible();
  await expect(original).toBeVisible();
  await input.setInputFiles({ ...file, buffer: Buffer.from(text) });
  await expect(page.getByText("Sub-diagram imported", { exact: true }).first()).toBeVisible();
  await expect(original).toHaveCount(0);
});

test("sub-diagram imports count the destination depth before updating the canvas or library", async ({ page }) => {
  const { input, original } = await openSubDiagram(page);
  const file = { name: "deep.json", mimeType: "application/json" };
  const library = () => page.evaluate(() => localStorage.getItem("dw:userDefinedObjects"));
  const before = await library();
  const wrap = (sub: DiagramData): DiagramData => ({
    nodes: [{ ...box, subDiagramId: "child" }], connections: [], subDiagrams: { child: sub },
  });
  let tree: DiagramData = { nodes: [box], connections: [], userDefinedObjects: { item: definition } };
  for (let i = 1; i < IMPORT_MAX_SUB_DIAGRAM_DEPTH; i++) tree = wrap(tree);
  await input.setInputFiles({ ...file, buffer: Buffer.from(JSON.stringify(wrap(tree))) });
  await expect(page.getByText(/Diagram nesting exceeds maximum depth/).first()).toBeVisible();
  await expect(original).toBeVisible();
  expect(await library()).toBe(before);
  await input.setInputFiles({ ...file, buffer: Buffer.from(JSON.stringify(tree)) });
  await expect(page.getByText("Sub-diagram imported", { exact: true }).first()).toBeVisible();
  await expect(original).toHaveCount(0);
  await expect.poll(library).toContain('"item"');
});
