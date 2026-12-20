import { expect, test } from "@playwright/test";
import { parseDiagramJsonSync } from "@/lib/diagram-json-import";
import { IMPORT_MAX_SUB_DIAGRAM_DEPTH } from "@/lib/import-json-limits";
import type { DiagramData, DiagramGroupingData } from "@/lib/types";
import {
  attachUserDefinedObjectToDiagram,
  buildEditDiagramFromUserDefinedObject,
  createUserDefinedObjectFromGroup,
  instantiateUserDefinedObjectAt,
  prepareDiagramDataForJsonExport,
  removeUserDefinedObjectFromDiagram,
  updateUserDefinedObjectFromEditDiagram,
} from "@/lib/user-defined-objects";

const box = { id: "a", type: "generic.object.rectangle", x: 100, y: 100 };
const group: DiagramGroupingData = { id: "group-1", type: "grouping", memberIds: ["a", "b"] };
const source: DiagramData = {
  nodes: [box, { ...box, id: "b", x: 300 }], connections: [], groupings: [group],
};
const point = { x: 400, y: 300 };
const original = {
  ...createUserDefinedObjectFromGroup("First", group, source),
  id: "user-defined-object-1", createdAt: 1, updatedAt: 1,
};
const incoming = { ...original, name: "Second", createdAt: 2, updatedAt: 2 };

test("two legacy objects with the same ID stay distinct after repeated drops, export and reload", () => {
  const tagged = attachUserDefinedObjectToDiagram(source, original, group.memberIds);
  const first = instantiateUserDefinedObjectAt(incoming, point, tagged);
  const both = instantiateUserDefinedObjectAt(incoming, { x: 600, y: 400 }, first);
  const saved = prepareDiagramDataForJsonExport(both, { [incoming.id]: incoming });
  const reloaded = parseDiagramJsonSync(JSON.parse(JSON.stringify(saved)));
  const placedId = reloaded.nodes[2].userDefinedObjectId!;
  expect(placedId).not.toBe(original.id);
  expect(reloaded.nodes.map(n => n.userDefinedObjectId)).toEqual([
    original.id, original.id, placedId, placedId, placedId, placedId,
  ]);
  expect(reloaded.userDefinedObjects![original.id].name).toBe("First");
  expect(reloaded.userDefinedObjects![placedId]).toMatchObject({ id: placedId, name: "Second" });
  expect(removeUserDefinedObjectFromDiagram(tagged, incoming.id, incoming.createdAt)).toBe(tagged);
});

test("object editing and file reload keep shared links, nested content and independent copies", () => {
  const linked = {
    ...source, nodes: source.nodes.map(n => ({ ...n, subDiagramId: "sub-1" })),
    subDiagrams: {
      "sub-1": { nodes: [{ ...box, subDiagramId: "legacy" }], connections: [] },
      unrelated: source,
    },
  };
  const root = { ...source, subDiagrams: { legacy: { ...source, globalProperties: { name: "Child" } } } };
  const object = createUserDefinedObjectFromGroup("Nested", group, linked, root);
  const edit = buildEditDiagramFromUserDefinedObject(object);
  expect(Object.keys(edit.subDiagrams!)).toEqual(["sub-1"]);
  edit.subDiagrams!["sub-1"].nodes[0].label = "Edited";
  expect(object.template.subDiagrams!["sub-1"].nodes[0].label).toBeUndefined();
  const updated = updateUserDefinedObjectFromEditDiagram(object, edit);
  const destination = { nodes: [], connections: [], subDiagrams: { "sub-1": source } };
  const first = instantiateUserDefinedObjectAt(updated, point, destination);
  const saved = prepareDiagramDataForJsonExport(first, {});
  const restored = parseDiagramJsonSync(JSON.parse(JSON.stringify(saved)));
  const second = instantiateUserDefinedObjectAt(restored.userDefinedObjects![object.id], point, restored);
  const [a, b, c, d] = second.nodes.map(n => n.subDiagramId!);
  expect(a).toBe(b);
  expect(c).toBe(d);
  expect(new Set([a, c, "sub-1"]).size).toBe(3);
  expect(second.subDiagrams!["sub-1"].nodes[0].label).toBeUndefined();
  const firstChild = second.subDiagrams![a];
  const secondChild = second.subDiagrams![c];
  expect(secondChild.nodes[0].label).toBe("Edited");
  expect(firstChild.nodes[0].subDiagramId).not.toBe(secondChild.nodes[0].subDiagramId);
  const nested = secondChild.subDiagrams![secondChild.nodes[0].subDiagramId!];
  expect(nested.globalProperties).toEqual({ name: "Child" });
  secondChild.nodes[0].label = "Changed";
  expect(firstChild.nodes[0].label).toBe("Edited");
});

test("a legacy template without child content cannot bind to an unrelated local diagram", () => {
  const object = { ...original, template: { ...original.template, nodes: [{ ...box, subDiagramId: "sub-1" }] } };
  const target = { nodes: [], connections: [], subDiagrams: { "sub-1": source } };
  const placed = instantiateUserDefinedObjectAt(object, point, target);
  expect(placed.nodes[0].subDiagramId).toBeUndefined();
  expect(placed.subDiagrams).toBe(target.subDiagrams);
});

test("template child diagrams respect the same depth limit as the canvas", () => {
  let child = source;
  for (let i = 0; i < IMPORT_MAX_SUB_DIAGRAM_DEPTH; i++) {
    child = { nodes: [box], connections: [], subDiagrams: { child } };
  }
  const object = { ...original, template: { ...original.template, subDiagrams: { child } } };
  expect(() => parseDiagramJsonSync({ ...source, userDefinedObjects: { [object.id]: object } }))
    .toThrow(/maximum depth/);
});

test("deleting a nested definition survives browser reload and keeps canvas nodes", async ({ page }) => {
  const nested = attachUserDefinedObjectToDiagram(source, original, group.memberIds);
  const diagramData = { nodes: [{ ...box, subDiagramId: "sub" }], connections: [], subDiagrams: { sub: nested } };
  await page.addInitScript(diagramData => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "yes");
    localStorage.setItem("dw:tabs", JSON.stringify([{ id: "draft", name: "Draft", diagramData, selectedItemIds: [] }]));
    localStorage.setItem("dw:activeTabId", "draft");
  }, diagramData);
  await page.goto("/");
  const manage = async () => {
    await page.locator('[data-tutorial-id="edit-menu"]').click();
    await page.getByRole("menuitem", { name: /Manage user-defined objects/ }).click();
  };
  await page.getByLabel("Close Draft").waitFor();
  await manage();
  await page.getByRole("dialog").getByTitle("Delete").click();
  await expect(page.getByText("Object removed", { exact: true }).first()).toBeVisible();
  await page.reload();
  await page.getByLabel("Close Draft").waitFor();
  const canvas = page.getByTestId("editor-canvas");
  await canvas.locator('[data-node-id="a"]').dblclick();
  await expect(canvas.locator('[data-node-id="b"]')).toBeVisible();
  await manage();
  await expect(page.getByRole("dialog").getByTitle("Delete")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("dw:userDefinedObjects")!))).toEqual({});
});
