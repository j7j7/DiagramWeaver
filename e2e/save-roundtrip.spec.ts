import { expect, test } from "@playwright/test";
import { createDiagramSaveHandler } from "@/lib/diagram-editor/diagram-editor-save-handler";
import { canCompressLayerReplaceToVisibleIds, stripConnectionDefaults } from "@/lib/diagram-editor/editor-support";
import { parseDiagramJsonSync } from "@/lib/diagram-json-import";
import { clampConnectionAnimation, DEFAULT_CONNECTION_ANIMATION } from "@/lib/connection-animation";
import { extractEmbeddedPresentations } from "@/lib/extract-embedded-presentations";
import { IMPORT_MAX_JSON_BYTES, IMPORT_MAX_SUB_DIAGRAM_DEPTH, getUtf8ByteLength, parseImportJsonText } from "@/lib/import-json-limits";
import { getDefaultLayersConfig } from "@/lib/layers-utils";
import { applyDiagramDelta, computeDiagramDelta } from "@/lib/presentation-delta";
import { createPresentationPrimarySlide } from "@/lib/presentation-primary-slide";
import type { DiagramData, DiagramDeltaOperation, PresentationDeck, Slide } from "@/lib/types";
import { collectUserDefinedObjectsFromDiagramTree, prepareDiagramDataForJsonExport } from "@/lib/user-defined-objects";
import { validateAndConvertJson } from "@/lib/viewer-utils";

function diagram(label: string): DiagramData {
  return {
    nodes: [
      { id: "n1", type: "generic.object.rectangle", label, x: 0, y: 0 },
      { id: "n2", type: "generic.object.rectangle", label: "End", x: 100, y: 100 },
    ],
    connections: [],
    groupings: [],
    layers: getDefaultLayersConfig(),
  };
}

// Exercise the actual file writer without requiring a browser permission prompt.
async function save(target: DiagramData, deck?: PresentationDeck, background = false, backup = false) {
  const active = diagram("Other diagram");
  const tabs = new Map([["active", active], ["target", target]]);
  const targetId = background ? "target" : "active";
  if (!background) tabs.set("active", target);
  const saved: string[] = [];
  let written: string | undefined;
  let warning: string | undefined;
  let download: string | undefined;
  const globals = ["window", "localStorage", "document", "MouseEvent"] as const;
  const originals = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  try {
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: {
        showSaveFilePicker: async () => ({
          createWritable: async () => ({
            write: async (text: string) => { written = text; },
            close: async () => {},
          }),
        }),
        confirm: (message: string) => { warning = message; return backup; },
      } },
      localStorage: { configurable: true, value: { getItem: () => null } },
      MouseEvent: { configurable: true, value: class {} },
      document: { configurable: true, value: {
        body: { appendChild() {}, removeChild() {} },
        createElement: () => ({ download: "", dispatchEvent() { download = this.download; return true; } }),
      } },
    });
    const handler = createDiagramSaveHandler({
      activeTabId: "active",
      getTab(id) {
        const diagramData = tabs.get(id);
        if (!diagramData) return null;
        return {
          id, name: id, diagramData, history: [], historyIndex: 0, selectedItem: null,
          selectedItemIds: new Set(), isConnectMode: false, jsonPanelOpen: false,
          canvasTransform: { x: 0, y: 0, k: 1 },
        };
      },
      getPresentationForTab(id) {
        const current = id === targetId ? deck : { id: "other", name: "Other deck", slides: [], createdAt: 1, updatedAt: 1 };
        return current && { masterDiagram: tabs.get(id)!, decks: [current], activeDeckId: current.id };
      },
      updateTab() {},
      markTabAsSaved(id) { saved.push(id!); },
      toast: () => ({ id: "1", dismiss() {}, update() {} }),
    });
    const ok = await handler(targetId);
    return { ok, written, saved, warning, download };
  } finally {
    globals.forEach((key, index) => {
      const descriptor = originals[index];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
}

test("Save & Close writes the background tab's own deck and restores slide changes", async () => {
  const base = diagram("Target");
  base.layers!.layers.push({ ...base.layers!.layers[0], id: "extra", name: "Extras" });
  const changed = structuredClone(base);
  changed.layers!.layers.pop();
  changed.nodes.pop();
  const routed = structuredClone(base);
  routed.layers!.layers.reverse();
  routed.connections.push({
    id: "edge", from: "n1", to: "n2", style: "orthogonal", lineType: "dashed", useSourceLineColor: true,
    orthogonalCustomRoute: true, waypoints: [{ x: 50, y: 5 }], mindmapRole: "link", mindmapPrimary: false,
    colorLock: false, colorEnd: "#ff0000", lineWidthLock: false, lineWidthEnd: 6, animation: { speed: 20 },
  });
  const deck: PresentationDeck = {
    id: "target-deck", name: "Target deck", createdAt: 1, updatedAt: 1,
    slides: [
      createPresentationPrimarySlide("target-deck"),
      { id: "deleted", description: "Present this slide", visibleLayerIds: ["extra"], diagramDelta: computeDiagramDelta(base, changed), createdAt: 2 },
      { id: "routed", diagramDelta: computeDiagramDelta(base, routed), createdAt: 3 },
    ],
  };
  const result = await save(base, deck, true);
  expect(result.ok).toBe(true);
  expect(result.saved).toEqual(["target"]);
  const parsed = parseImportJsonText(result.written!);
  const restored = parseDiagramJsonSync(parsed);
  expect(validateAndConvertJson(parsed)).toEqual(restored);
  const { decks } = extractEmbeddedPresentations(parsed, restored);
  expect(restored.nodes[0].label).toBe("Target");
  expect(decks.map((d) => d.name)).toEqual(["Target deck"]);
  const [, deletion, route] = decks[0].slides;
  expect(deletion.description).toBe("Present this slide");
  expect(deletion.visibleLayerIds).toEqual(["extra"]);
  expect(route.description).toBeUndefined();
  expect(route.visibleLayerIds).toBeUndefined();
  const reduced = applyDiagramDelta(restored, deletion.diagramDelta);
  expect(reduced.nodes.map((n) => n.label)).toEqual(["Target"]);
  expect(reduced.layers).toEqual(changed.layers);
  const resolved = applyDiagramDelta(restored, route.diagramDelta);
  expect(resolved.layers).toEqual(routed.layers);
  expect(resolved.connections).toEqual(routed.connections);
});

test("saving compact slides preserves the order of overlapping edits", async () => {
  const base = diagram("Start");
  const changes: DiagramDeltaOperation[][] = [
    [
      { op: "replace", path: "/nodes", value: [base.nodes[1]] },
      { op: "replace", path: "/nodes/0/label", value: "Modified" },
    ],
    [
      { op: "replace", path: "/connections", value: [{ id: "line", from: "n1", to: "n2" }] },
      { op: "remove", path: "connections/0" },
    ],
    [
      { op: "replace", path: "/layers/layers", value: base.layers!.layers },
      { op: "replace", path: "/layers", value: { ...base.layers, layers: [] } },
    ],
    [
      { op: "replace", path: "/nodes", value: [] },
      { op: "replace", path: "/", value: base },
    ],
    [
      { op: "replace", path: "/nodes", value: [] },
      { op: "replace", path: "/nodes", value: [{ ...base.nodes[0], label: "Updated" }] },
    ],
  ];
  const deck: PresentationDeck = {
    id: "deck", name: "Edits", createdAt: 1, updatedAt: 1,
    slides: [createPresentationPrimarySlide("deck"), ...changes.map<Slide>((operations, i) => ({
      id: String(i), createdAt: 1, diagramDelta: { version: "1.0", operations, compressed: true },
    }))],
  };
  const result = await save(base, deck);
  expect(result.ok).toBe(true);
  const parsed = parseImportJsonText(result.written!);
  const restored = parseDiagramJsonSync(parsed);
  const { decks } = extractEmbeddedPresentations(parsed, restored);
  expect(decks[0].slides.map(slide => applyDiagramDelta(restored, slide.diagramDelta)))
    .toEqual(deck.slides.map(slide => applyDiagramDelta(restored, slide.diagramDelta)));
});

test("repeated independent changes still use compact tables, including hidden nodes", async () => {
  const base = diagram("Start");
  base.layers!.layers.push({ ...base.layers!.layers[0], id: "extra", name: "Extra", visible: false });
  base.nodes[1].layer = "extra";
  const changed = structuredClone(base);
  changed.nodes.reverse();
  changed.layers!.layers[1].visible = true;
  changed.connections.push({ id: "line", from: "n1", to: "n2" });
  const diagramDelta = computeDiagramDelta(base, changed);
  const deck: PresentationDeck = {
    id: "deck", name: "Repeats", createdAt: 1, updatedAt: 1,
    slides: [createPresentationPrimarySlide("deck"), ...["one", "two"].map(id => ({ id, createdAt: 1, diagramDelta }))],
  };
  const result = await save(base, deck);
  expect(result.ok).toBe(true);
  const parsed = parseImportJsonText(result.written!);
  const refs = { ni: 0, li: 0, ci: 0 };
  expect(parsed).toMatchObject({ presentations: { d: [{ s: [{}, { r: refs }, { r: refs }] }] } });
  const restored = parseDiagramJsonSync(parsed);
  const { decks } = extractEmbeddedPresentations(parsed, restored);
  for (const slide of decks[0].slides.slice(1)) {
    expect(applyDiagramDelta(restored, slide.diagramDelta)).toEqual(applyDiagramDelta(restored, diagramDelta));
  }
});

test("compact connection settings retain enabled, disabled and legacy animation behavior", () => {
  for (const animation of [
    DEFAULT_CONNECTION_ANIMATION,
    { ...DEFAULT_CONNECTION_ANIMATION, enabled: true },
    { ...DEFAULT_CONNECTION_ANIMATION, enabled: false, speed: -10 },
    { speed: 20 },
  ]) {
    const compact = stripConnectionDefaults({ from: "a", to: "b", animation });
    expect(clampConnectionAnimation(compact.animation)).toEqual(clampConnectionAnimation(animation));
  }
});

test("visibility-only layer changes remain compact", () => {
  const layers = getDefaultLayersConfig();
  expect(canCompressLayerReplaceToVisibleIds([{ ...layers.layers[0], visible: false }], layers)).toEqual([]);
});

test("a formatted file over the import limit saves as reopenable compact JSON", async () => {
  const base = diagram("x".repeat(IMPORT_MAX_JSON_BYTES - 10_000));
  for (let i = 0; i < 100; i++) base.nodes.push({ ...base.nodes[1], id: "extra" + i });
  expect(getUtf8ByteLength(JSON.stringify(base, null, 2))).toBeGreaterThan(IMPORT_MAX_JSON_BYTES);
  const result = await save(base);
  expect(result.ok).toBe(true);
  expect(result.saved).toEqual(["active"]);
  expect(validateAndConvertJson(parseImportJsonText(result.written!)).nodes).toHaveLength(102);
});

test("oversized UTF-8 diagrams stay unsaved and only offer a separate backup", async () => {
  const base = diagram("城".repeat(Math.ceil(IMPORT_MAX_JSON_BYTES / 3)));
  for (const backup of [false, true]) {
    const result = await save(base, undefined, false, backup);
    expect(result.ok).toBe(false);
    expect(result.warning).toContain("import limit");
    expect(result.saved).toEqual([]);
    expect(result.written).toBeUndefined();
    expect(result.download).toBe(backup ? "active.backup.json" : undefined);
  }
});

test("save accepts the import depth limit but leaves deeper diagrams unsaved", async () => {
  const nest = (child: DiagramData): DiagramData => ({
    nodes: [{id: "parent", type: "generic.object.rectangle", subDiagramId: "sub"}],
    connections: [], subDiagrams: {sub: child},
  });
  let tree = diagram("leaf");
  for (let i = 0; i < IMPORT_MAX_SUB_DIAGRAM_DEPTH; i++) tree = nest(tree);
  const atLimit = await save(tree);
  expect(atLimit.ok).toBe(true);
  expect(parseDiagramJsonSync(parseImportJsonText(atLimit.written!)).subDiagrams).toBeDefined();
  const tooDeep = await save(nest(tree));
  expect(tooDeep.ok).toBe(false);
  expect(tooDeep.saved).toEqual([]);
  expect(tooDeep.written).toBeUndefined();
});

test("deeply nested objects travel with the exported diagram without unrelated library entries", () => {
  const leaf = diagram("Leaf");
  leaf.nodes[0].userDefinedObjectId = "shared";
  const definition = {
    id: "shared", name: "Object", iconSvg: "<svg/>", createdAt: 1, updatedAt: 1,
    template: { nodes: [], connections: [], width: 80, height: 30 },
  };
  const root = { ...diagram("Root"), subDiagrams: { sub: { ...diagram("Sub"), subDiagrams: { leaf } } } };
  const exported = prepareDiagramDataForJsonExport(root, {
    shared: definition, unused: { ...definition, id: "unused" },
  });
  const parsed = parseDiagramJsonSync(JSON.parse(JSON.stringify(exported)));
  expect(collectUserDefinedObjectsFromDiagramTree(parsed)).toEqual({ shared: definition });
  expect(leaf.userDefinedObjects).toBeUndefined();
});
