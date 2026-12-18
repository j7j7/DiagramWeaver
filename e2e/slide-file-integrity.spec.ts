import { expect, test } from "@playwright/test";
import { extractEmbeddedPresentations } from "@/lib/extract-embedded-presentations";
import { getDefaultLayersConfig } from "@/lib/layers-utils";
import { applyDiagramDelta, computeDiagramDelta } from "@/lib/presentation-delta";
import { createPresentationPrimarySlide } from "@/lib/presentation-primary-slide";
import type { DiagramData } from "@/lib/types";

const layers = getDefaultLayersConfig();
layers.layers.push({ ...layers.layers[0], id: "hidden", name: "Hidden", visible: false });
const base: DiagramData = {
  nodes: [
    { id: "a", type: "generic.object.rectangle", label: "A" },
    { id: "b", type: "generic.object.rectangle", label: "B", layer: "hidden" },
  ],
  layers,
  connections: [],
  globalProperties: { sibling: "Keep me" },
};

function readSlide(r: unknown, tables: object = {}) {
  const presentations = { v: 2, d: [{ ...tables, s: [{}, { r }] }] };
  const { decks } = extractEmbeddedPresentations({ presentations }, base);
  return applyDiagramDelta(base, decks[0].slides[1].diagramDelta);
}

test("compact references retain hidden nodes, layer visibility and legacy connections", () => {
  const c = [{ from: "a", to: "b", arrow: true }];
  for (const slide of [
    readSlide({ n: ["b", "a"], l: ["hidden"], c }),
    readSlide({ ni: 0, li: 0, ci: 0 }, { tn: [["b", "a"]], tl: [["hidden"]], tc: [c] }),
  ]) {
    expect(slide.nodes).toEqual([...base.nodes].reverse());
    expect(slide.layers?.layers.map(layer => layer.visible)).toEqual([false, true]);
    expect(slide.connections).toEqual([{ ...c[0], id: expect.any(String) }]);
  }
  const empty = readSlide({ n: [], l: [], c: [] });
  expect(empty.nodes).toEqual([]);
  expect(empty.layers?.layers.every(layer => !layer.visible)).toBe(true);
  expect(empty.connections).toEqual([]);
});

test("broken compact references identify the affected deck, slide and reference", () => {
  for (const [refs, tables, field] of [
    [{ ni: 100 }, {}, "node"],
    [{ li: -1 }, { tl: [[]] }, "layer"],
    [{ ci: 0.5 }, { tc: [[]] }, "connection"],
    [{ ni: "0" }, { tn: [[]] }, "node"],
    [{ ni: 0 }, { tn: [null] }, "node"],
    [{ li: 0 }, { tl: {} }, "layer"],
    [{ ci: 0 }, { tc: [[null]] }, "connection"],
    [{ n: ["missing"] }, {}, "node"],
    [{ li: 0 }, { tl: [["missing"]] }, "layer"],
    [{ c: [{ from: "a" }] }, {}, "connection"],
    [{ l: "hidden" }, {}, "layer"],
    [{ n: [], ni: 0 }, { tn: [["a"]] }, "node"],
  ] as const) {
    expect(() => readSlide(refs, tables)).toThrow(new RegExp("deck 1.*slide 2.*" + field, "i"));
  }
});

test("empty property names survive adding, replacing and removing slide values", () => {
  const first = { ...base, globalProperties: { ...base.globalProperties, "": "First" } };
  const second = { ...first, globalProperties: { ...first.globalProperties, "": "Second" } };
  for (const [from, to] of [[base, first], [first, second], [second, base]]) {
    expect(applyDiagramDelta(from, computeDiagramDelta(from, to))).toEqual(to);
  }
});

test("legacy chained slides migrate using the full master, including hidden nodes", () => {
  const slide = createPresentationPrimarySlide("legacy");
  const changed = structuredClone(base);
  changed.nodes[1].label = "Updated";
  const presentations = {
    activeDeckId: "legacy",
    decks: [{
      id: "legacy", name: "Old format", createdAt: 1, updatedAt: 1, presentationDeltaMode: "chain",
      slides: [slide, {
        id: "next", createdAt: 2,
        diagramDelta: {
          ...slide.diagramDelta,
          operations: [{ op: "replace", path: "/nodes/1/label", value: "Updated" }],
        },
      }],
    }],
  };
  const { decks, activeDeckId } = extractEmbeddedPresentations({ presentations }, base);
  expect(activeDeckId).toBe("legacy");
  expect(decks[0].presentationDeltaMode).toBe("master");
  expect(applyDiagramDelta(base, decks[0].slides[1].diagramDelta)).toEqual(changed);
});
