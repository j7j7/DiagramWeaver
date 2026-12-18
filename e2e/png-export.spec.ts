import { expect, test } from "@playwright/test";
import { DROP_POSITIONS, EditorPage } from "./helpers/editor-page";
import { PALETTE } from "./helpers/palette-items";
import { PerfLogger } from "./helpers/perf-logger";
import type { EditorCanvasHandle } from "@/components/editor/editor-canvas";
import type { DiagramEditorToastFn } from "@/components/editor/diagram-editor-inner-props";
import { createDiagramExportHandlers } from "@/lib/diagram-editor/diagram-editor-export-handlers";
import type { ContentBounds } from "@/lib/presentation-viewport-fit";
import { getDefaultLayersConfig } from "@/lib/layers-utils";
import { computeDiagramDelta } from "@/lib/presentation-delta";
import { createPresentationPrimarySlide } from "@/lib/presentation-primary-slide";
import type { DiagramData, PresentationDeck } from "@/lib/types";

async function exportSlides(
  numbers: number[],
  pickers: Record<string, unknown> = {},
  mode: "master" | "chain" = "master",
) {
  const layers = getDefaultLayersConfig();
  layers.layers[0].visible = false;
  const base: DiagramData = {
    nodes: [{ id: "n", type: "generic.object.rectangle", label: "Hidden", x: 0, y: 0 }],
    connections: [],
    layers,
  };
  const visible = structuredClone(base);
  visible.layers!.layers[0].visible = true;
  const draft = structuredClone(visible);
  draft.nodes[0].x = 500;
  const reveal = computeDiagramDelta(base, visible);
  let revealReads = 0;
  const deck: PresentationDeck = {
    id: "deck", name: "Deck", createdAt: 1, updatedAt: 1, presentationDeltaMode: mode,
    slides: [
      createPresentationPrimarySlide("deck"),
      { id: "reveal", get diagramDelta() { revealReads++; return reveal; }, createdAt: 2 },
      { id: "draft", diagramDelta: computeDiagramDelta(visible, visible), createdAt: 3 },
      { id: "unchanged", diagramDelta: computeDiagramDelta(visible, visible), createdAt: 4 },
    ],
  };
  const downloads: string[] = [];
  const messages: Parameters<DiagramEditorToastFn>[0][] = [];
  const captures: { diagram: DiagramData | null; bounds: ContentBounds | null | undefined }[] = [];
  let diagram: DiagramData | null = null;
  const editor = {
    async captureSnapshotPng(options) {
      captures.push({ diagram, bounds: options?.fitBounds });
      return "data:image/png;base64,QQ==";
    },
  } as EditorCanvasHandle;
  const handlers = createDiagramExportHandlers({
    editorRef: { current: editor },
    toast(message) { messages.push(message); return { id: "1", dismiss() {}, update() {} }; },
    setExportDialogOpen() {},
    setExportDialogFormat() {},
    activeTab: { name: "Example" },
    activeDiagramStack: [],
    activePresentationDeckId: deck.id,
    presentationDecks: [deck],
    activePresentationSlideId: "draft",
    presentationDraftDiagram: draft,
    setExportDiagram(next) { diagram = typeof next === "function" ? next(diagram) : next; },
    tabDiagramData: base,
    presentationMasterDiagram: base,
  });

  const globals = ["window", "document", "requestAnimationFrame"] as const;
  const originals = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  try {
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: pickers },
      document: { configurable: true, value: {
        body: { appendChild() {}, removeChild() {} },
        createElement: () => ({ download: "", click() { downloads.push(this.download); } }),
      } },
      requestAnimationFrame: { configurable: true, value: (fn: FrameRequestCallback) => fn(0) },
    });
    await handlers.handleExport({ format: "png", backgroundColor: "white", pngSlideNumbers: numbers });
  } finally {
    globals.forEach((key, i) => {
      const descriptor = originals[i];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  expect(diagram).toBeNull();
  return { captures, messages, downloads, revealReads };
}

for (const mode of ["master", "chain"] as const) {
  test(`PNG export applies ${mode} deltas before visibility and shares the live draft's framing`, async () => {
    const { captures, downloads, revealReads } = await exportSlides([3, 1, 2, 2], {}, mode);
    expect(downloads).toEqual(["Example-1.png", "Example-2.png", "Example-3.png"]);
    expect(revealReads).toBe(1);
    expect(captures[0].diagram?.nodes).toHaveLength(0);
    expect(captures[1].diagram?.nodes[0]?.id).toBe("n");
    expect(captures[2].diagram?.nodes[0]?.x).toBe(500);
    const bounds = captures[0].bounds;
    expect(bounds?.minX).toBeLessThanOrEqual(0);
    expect(bounds?.maxX).toBeGreaterThanOrEqual(500);
    expect(captures[1].bounds).toBe(bounds);
    expect(captures[2].bounds).toBe(bounds);
  });
}

for (const numbers of [[2], [1, 2]]) {
  test(`cancelling a ${numbers.length}-slide PNG export skips capture and download`, async () => {
    const cancel = async () => { throw new DOMException("Cancelled", "AbortError"); };
    const result = await exportSlides(numbers, { showDirectoryPicker: cancel, showSaveFilePicker: cancel });
    expect(result.captures).toEqual([]);
    expect(result.downloads).toEqual([]);
    expect(result.messages).toEqual([]);
  });

  test(`a ${numbers.length}-slide PNG export writes each selected file once`, async () => {
    const written: string[] = [];
    const handle = (name: string) => ({
      createWritable: async () => ({
        async write(blob: Blob) { expect(blob.type).toBe("image/png"); },
        async close() { written.push(name); },
      }),
    });
    const result = await exportSlides(numbers, {
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => handle(suggestedName),
      showDirectoryPicker: async ({ mode }: { mode: string }) => {
        expect(mode).toBe("readwrite");
        return { getFileHandle: handle };
      },
    });
    expect(written).toEqual(numbers.map((n) => `Example-${n}.png`));
    expect(result.downloads).toEqual([]);
    expect(result.messages).toMatchObject([{ title: "Exported" }]);
  });
}

test("a failed directory write after one saved PNG does not redownload any slide", async () => {
  const saved: string[] = [];
  const result = await exportSlides([1, 2], {
    showDirectoryPicker: async () => ({
      getFileHandle: async (name: string) => ({
        createWritable: async () => ({
          async write() { if (saved.length) throw new Error("Disk full"); },
          async close() { saved.push(name); },
        }),
      }),
    }),
  });
  expect(saved).toEqual(["Example-1.png"]);
  expect(result.downloads).toEqual([]);
  expect(result.messages).toMatchObject([{ variant: "destructive", description: expect.stringContaining("1 of 2") }]);
});

test("a single PNG uses the file picker and reports access failure without downloading", async () => {
  const result = await exportSlides([2], {
    showSaveFilePicker: async () => { throw new DOMException("Denied", "NotAllowedError"); },
  });
  expect(result.downloads).toEqual([]);
  expect(result.messages).toMatchObject([{ variant: "destructive" }]);
});

test("a layer hidden on the master is visible in the actual PNG of the slide that reveals it", async ({page}, info) => {
  const layers = getDefaultLayersConfig();
  layers.layers.push({ ...layers.layers[0], id: "secret", name: "Hidden", visible: false });
  const diagramData: DiagramData = {
    nodes: [{ id: "hidden", layer: "secret", type: "generic.object.rectangle", label: "Reveal", x: 120, y: 120, width: 160, height: 90, backgroundStyle: "solid", backgroundColor: "#ff0000", backgroundColors: ["#ff0000"] }],
    connections: [], groupings: [], layers,
  };
  const shown = structuredClone(diagramData);
  shown.layers!.layers[1].visible = true;
  const tab = {
    id: "doc", name: "Example", diagramData, selectedItemIds: [], selectedItem: null,
    isConnectMode: false, jsonPanelOpen: false, canvasTransform: { x: 0, y: 0, k: 1 },
  };
  const primary = createPresentationPrimarySlide("deck");
  const slide = { id: "second", title: "Reveal layer", createdAt: 2, diagramDelta: computeDiagramDelta(diagramData, shown) };
  const deck = {id: "deck", name: "Deck", createdAt: 1, updatedAt: 1, slides: [primary, slide], presentationDeltaMode: "master"};
  await page.addInitScript(({tab, deck}) => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:tabs", JSON.stringify([tab]));
    localStorage.setItem("dw:activeTabId", tab.id);
    localStorage.setItem("dw:presentation:decks-by-tab", JSON.stringify({
      doc: {decks: [deck], activeDeckId: deck.id, activeSlideId: deck.slides[0].id},
    }));
    Object.defineProperty(window, "showDirectoryPicker", {value: async () => ({
      getFileHandle: async (name: string) => ({
        createWritable: async () => ({
          async write(blob: Blob) {
            const bitmap = await createImageBitmap(blob);
            const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
            ctx.drawImage(bitmap, 0, 0);
            const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
            let red = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              if (pixels[i] > 200 && pixels[i + 1] < 65 && pixels[i + 2] < 65 && pixels[i + 3] > 200) red++;
            }
            sessionStorage.setItem(name, String(red));
            bitmap.close();
          },
          async close() {},
        }),
      }),
    })});
  }, {tab, deck});
  await page.goto("/");
  await expect(page.getByTitle("Reveal layer", {exact: true})).toBeVisible();
  // A master edit must preserve hidden objects when recalculating the slide changes.
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "png", {}));
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect2);
  await page.getByRole("menuitem", {name: "File", exact: true}).click();
  await page.getByRole("menuitem", {name: "Export PNG", exact: true}).first().click();
  await page.getByText("All slides", {exact: true}).click();
  await page.getByRole("button", {name: "Export", exact: true}).click();
  await expect(page.getByText("Exported", {exact: true}).first()).toBeVisible({timeout: 20000});
  const counts = await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.endsWith(".png")).sort().map(k => Number(sessionStorage.getItem(k))));
  expect(counts).toHaveLength(2);
  expect(counts[0]).toBe(0);
  expect(counts[1]).toBeGreaterThan(100);
  await expect(page.getByTestId("editor-canvas").locator("[data-node-id]")).toHaveCount(1);
});
