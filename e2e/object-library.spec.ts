import { expect, test } from "@playwright/test";
import type { DiagramData, DiagramGroupingData } from "@/lib/types";
import {
  attachUserDefinedObjectToDiagram,
  buildEditDiagramFromUserDefinedObject,
  createUserDefinedObjectFromGroup,
  instantiateUserDefinedObjectAt,
  mergeDiagramObjectsIntoLibrary,
  prepareDiagramDataForJsonExport,
  propagateUserDefinedObjectToDiagram,
  updateUserDefinedObjectFromEditDiagram,
} from "@/lib/user-defined-objects";

const group: DiagramGroupingData = { id: "group-1", type: "grouping", memberIds: ["a", "b"] };
const diagram: DiagramData = {
  nodes: [
    { id: "a", x: 200, y: 100, type: "generic.object.rectangle", label: "First" },
    { id: "b", x: 600, y: 100, type: "generic.object.rectangle", label: "Second" },
  ],
  connections: [{
    id: "edge", from: "a", to: "b", style: "orthogonal", orthogonalCustomRoute: true,
    waypoints: [{ id: "bend", x: 420, y: 340 }, { x: 520.5, y: 340 }],
  }],
  groupings: [group],
};

test("objects created independently stay distinct when their diagrams share a library", () => {
  const first = createUserDefinedObjectFromGroup("First template", group, diagram);
  const second = createUserDefinedObjectFromGroup("Second template", group, diagram);
  expect(second.id).not.toBe(first.id);
  const tagged = attachUserDefinedObjectToDiagram(diagram, first, group.memberIds);
  const library = { [first.id]: first, [second.id]: second };
  expect(prepareDiagramDataForJsonExport(tagged, library).userDefinedObjects).toEqual({ [first.id]: first });

  // Files from older versions may already have matching sequential IDs.
  const other = { ...second, id: first.id, createdAt: first.createdAt + 1, updatedAt: first.updatedAt + 1 };
  const previous = { [first.id]: other };
  expect(mergeDiagramObjectsIntoLibrary(previous, tagged)).toBe(previous);
  expect(propagateUserDefinedObjectToDiagram(tagged, other)).toBe(tagged);
  expect(prepareDiagramDataForJsonExport(tagged, previous).userDefinedObjects?.[first.id]).toEqual(first);
});

test("routed templates keep the same bends through editing and multiple drops", () => {
  const original = createUserDefinedObjectFromGroup("Routed", group, diagram);
  const edit = buildEditDiagramFromUserDefinedObject(original);
  const updated = updateUserDefinedObjectFromEditDiagram(original, edit);
  expect(updated.template.connections[0].waypoints).toEqual([{id: "bend", x: 220, y: 240}, {x: 320.5, y: 240}]);
  const first = instantiateUserDefinedObjectAt(updated, {x: 1000, y: 500}, {nodes: [], connections: []});
  const both = instantiateUserDefinedObjectAt(updated, {x: 200, y: 100}, first);
  expect(both.connections[0]).toMatchObject({
    from: both.nodes[0].id, to: both.nodes[1].id, orthogonalCustomRoute: true,
    waypoints: [{id: "bend", x: 1220, y: 740}, {x: 1320.5, y: 740}],
  });
  expect(both.connections[1].waypoints).toEqual(diagram.connections[0].waypoints);
  expect(original.template.connections[0].waypoints).toEqual(updated.template.connections[0].waypoints);
});

test("a full library keeps the edit tab open until a retry actually stores the object", async ({page}) => {
  const original = createUserDefinedObjectFromGroup("Template", group, diagram);
  const edit = buildEditDiagramFromUserDefinedObject(original);
  edit.nodes[0].label = "New label";
  await page.addInitScript(({original, edit}) => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:userDefinedObjects", JSON.stringify({[original.id]: original}));
    const tab = { id: "other", name: "Other", selectedItemIds: [], jsonPanelOpen: false,
      diagramData: {nodes: [], connections: []} };
    localStorage.setItem("dw:tabs", JSON.stringify([tab, {
      ...tab, id: "draft", name: "Draft", diagramData: edit, savedDataHash: "previous",
      userDefinedObjectEdit: {objectId: original.id, returnTabId: "other"},
    }]));
    localStorage.setItem("dw:activeTabId", "draft");
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "dw:userDefinedObjects" && !sessionStorage.getItem("retry")) {
        throw new DOMException("Quota full", "QuotaExceededError");
      }
      set.call(this, key, value);
    };
  }, {original, edit});
  await page.goto("/");
  const tab = page.getByLabel("Close Draft");
  await expect(tab).toBeVisible();
  const save = async () => {
    await page.locator('[data-tutorial-id="edit-menu"]').click();
    await page.getByRole("menuitem", {name: "Save user-defined object", exact: true}).click();
  };
  const storedLabel = () => page.evaluate(id =>
    JSON.parse(localStorage.getItem("dw:userDefinedObjects")!)[id].template.nodes[0].label, original.id);
  await save();
  await expect(page.getByText("Object library not saved", {exact: true}).first()).toBeVisible();
  await expect(tab).toBeVisible();
  expect(await storedLabel()).toBe("First");
  await page.evaluate(() => sessionStorage.setItem("retry", "1"));
  await save();
  await expect(tab).toHaveCount(0);
  expect(await storedLabel()).toBe("New label");
});
