import { expect, test, type Page } from "@playwright/test";
import { parseDiagramJsonSync } from "@/lib/diagram-json-import";
import { extractEmbeddedPresentations } from "@/lib/extract-embedded-presentations";
import { createPresentationPrimarySlide } from "@/lib/presentation-primary-slide";
import { getPresentationDeltaMode, resolvePresentationSlideDiagrams } from "@/lib/presentation-slide-chain";
import { removeSubDiagramAtStack } from "@/lib/sub-diagram-utils";
import type { DiagramData, PresentationDeck } from "@/lib/types";

const box = { id: "original", type: "generic.object.rectangle", x: 200, y: 200, label: "Original" };
const linked = { ...box, id: "parent", label: "Parent", subDiagramId: "child" };
const child = { nodes: [box], connections: [] };

async function openEditor(page: Page, diagramData: DiagramData, backgroundDeck?: PresentationDeck) {
  await page.addInitScript(({ diagramData, backgroundDeck }) => {
    const draft = {
      id: "draft", name: "Draft", diagramData, selectedItemIds: [], jsonPanelOpen: false,
      hasUnsavedPresentations: !!backgroundDeck,
    };
    const tabs = [draft];
    if (backgroundDeck) {
      tabs.push({ ...draft, id: "other", name: "Other", hasUnsavedPresentations: false, diagramData: { nodes: [], connections: [] } });
      localStorage.setItem("dw:presentation:decks-by-tab", JSON.stringify({
        draft: { decks: [backgroundDeck], activeDeckId: backgroundDeck.id, activeSlideId: backgroundDeck.slides[0].id },
      }));
    }
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:leftSidebar:mode", "disabled");
    localStorage.setItem("dw:tabs", JSON.stringify(tabs));
    localStorage.setItem("dw:activeTabId", backgroundDeck ? "other" : draft.id);
    Object.defineProperty(window, "showSaveFilePicker", { value: async () => ({
      name: "draft.json",
      createWritable: async () => ({
        write: async (text: string) => sessionStorage.setItem("export", text),
        close: async () => {},
      }),
    }) });
  }, { diagramData, backgroundDeck });
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dw:tabs"))).toBeNull();
  return page.getByTestId("editor-canvas");
}

async function readSave(page: Page, background = false) {
  if (background) {
    await page.getByLabel("Close Draft").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save", exact: true }).click();
  } else {
    await page.keyboard.press(await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta+s" : "Control+s"));
  }
  await page.waitForFunction(() => sessionStorage.getItem("export") !== null);
  const json = await page.evaluate(() => JSON.parse(sessionStorage.getItem("export")!));
  return { json, diagram: parseDiagramJsonSync(json) };
}

test("File → Import Mermaid replaces only the open sub-diagram", async ({ page }) => {
  const canvas = await openEditor(page, { nodes: [linked], connections: [], subDiagrams: { child } });
  await canvas.locator('[data-node-id="parent"]').dblclick();
  await expect(canvas.locator('[data-node-id="original"]')).toBeVisible();
  await page.locator('[data-tutorial-id="file-menu"]').click();
  const choose = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Import Mermaid" }).click();
  await (await choose).setFiles({ name: "graph.mmd", mimeType: "text/plain", buffer: Buffer.from("flowchart TD\nA[Start] --> B[End]") });
  await expect(canvas.locator("[data-node-id]")).toHaveCount(2);
  const { diagram } = await readSave(page);
  expect(diagram.nodes).toMatchObject([linked]);
  const imported = diagram.subDiagrams!.child;
  expect(imported.nodes.map(n => n.label)).toEqual(["Start", "End"]);
  expect(imported.connections).toMatchObject([{ from: imported.nodes[0].id, to: imported.nodes[1].id }]);
});

test("unlinking a copy keeps the other node's sub-diagram in the file and on canvas", async ({ page }) => {
  const canvas = await openEditor(page, {
    nodes: [linked, { ...linked, id: "copy", x: 400 }], connections: [], subDiagrams: { child },
  });
  await canvas.locator('[data-node-id="copy"]').click({ button: "right" });
  await page.getByText("Remove sub-diagram link", { exact: true }).click();
  const { diagram } = await readSave(page);
  expect(diagram.nodes.find(n => n.id === "copy")?.subDiagramId).toBeUndefined();
  expect(diagram.nodes.find(n => n.id === "parent")?.subDiagramId).toBe("child");
  expect(diagram.subDiagrams?.child).toMatchObject(child);
  await canvas.locator('[data-node-id="parent"]').dblclick();
  await expect(canvas.locator('[data-node-id="original"]')).toBeVisible();
});

test("opening one legacy link keeps the shared root target available to a second branch", async ({ page }) => {
  const branch = { nodes: [linked], connections: [] };
  const canvas = await openEditor(page, {
    nodes: [
      { ...linked, id: "first", subDiagramId: "one" },
      { ...linked, id: "second", subDiagramId: "two", x: 400 },
    ],
    connections: [], subDiagrams: { one: branch, two: branch, child },
  });
  await canvas.locator('[data-node-id="first"]').dblclick();
  await canvas.locator('[data-node-id="parent"]').dblclick();
  await expect(canvas.locator('[data-node-id="original"]')).toBeVisible();
  const { diagram } = await readSave(page);
  expect(diagram.subDiagrams?.one.subDiagrams?.child).toMatchObject(child);
  expect(diagram.subDiagrams?.child).toMatchObject(child);
});

test("removing the last link releases its target without touching a same-named nested child", () => {
  const nested = { nodes: [linked], connections: [], subDiagrams: { child } };
  const result = removeSubDiagramAtStack({ nodes: [], connections: [], subDiagrams: { nested, child } }, [], "child");
  expect(result.subDiagrams).toEqual({ nested });
});

test("Save & Close of an inactive legacy deck preserves changes inherited from prior slides", async ({ page }) => {
  const first = createPresentationPrimarySlide("legacy");
  const slide = (id: string, key: string, value: string | number) => ({
    ...first, id, diagramDelta: {
      ...first.diagramDelta, operations: [{ op: "replace" as const, path: `/nodes/0/${key}`, value }],
    },
  });
  const deck: PresentationDeck = {
    id: "legacy", name: "Legacy", presentationDeltaMode: "chain", createdAt: 1, updatedAt: 1,
    slides: [first, slide("second", "label", "Renamed"), slide("third", "x", 460)],
  };
  await openEditor(page, child, deck);
  const { diagram, json } = await readSave(page, true);
  const saved = extractEmbeddedPresentations(json, diagram).decks[0];
  const slides = resolvePresentationSlideDiagrams(diagram, saved.slides, getPresentationDeltaMode(saved));
  expect(slides.map(s => [s.nodes[0].label, s.nodes[0].x])).toEqual([
    ["Original", 200], ["Renamed", 200], ["Renamed", 460],
  ]);
});
