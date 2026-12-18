import { expect, test } from "@playwright/test";
import { parseDiagramJson } from "@/lib/schemas";
import { getConnectorLineVertices } from "@/lib/line-curve-path";
import {
  insertTimelineEntryNearArcRatio,
  layoutTimelineEntriesAbs,
  timelineDragSolveFromDiagramPoint,
  TIMELINE_NODE_TYPE,
} from "@/lib/timeline-layout";
import { timelinePaletteVariant, timelinePresetProps } from "@/lib/timeline-presets";
import type { DiagramNodeData } from "@/lib/types";

const center = { x: 500, y: 450 };

test("classic and preset timelines share the saved node type and preserve marker details", () => {
  const nodes: DiagramNodeData[] = [
    { id: "classic", type: TIMELINE_NODE_TYPE, timelineEntries: [{ id: "one", label: "Step 1" }] },
  ];
  for (const variant of ["milestone", "progression", "roadmap"] as const) {
    expect(timelinePaletteVariant(`generic.object.${variant}-timeline`)).toBe(variant);
    nodes.push({ id: variant, type: TIMELINE_NODE_TYPE, ...timelinePresetProps(variant, variant, center) });
  }
  const restored = parseDiagramJson(JSON.parse(JSON.stringify({ nodes })));
  expect(restored.nodes).toMatchObject(nodes);
  for (const node of nodes) {
    const result = insertTimelineEntryNearArcRatio(node, 0.24);
    const inserted = result.timelineEntries?.find((entry) => entry.t === 0.24);
    expect(inserted).toBeDefined();
    if (node.timelineVariant === "milestone") expect(inserted?.progress).toBe(0);
    else if (node.timelineVariant) expect(inserted?.icon).toBeTruthy();
    else expect(inserted?.label).toBe("Step 2");
  }
});

test("paired cards keep their own anchors when dragged and roadmap stations stay off bends", () => {
  const node = { type: TIMELINE_NODE_TYPE, id: "m", ...timelinePresetProps("milestone", "m", center) };
  const cards = layoutTimelineEntriesAbs(node);
  expect(cards).toHaveLength(6);
  for (const [i, card] of cards.entries()) {
    if (i % 2 === 1) expect(card.cardCenter.x).toBeCloseTo(cards[i - 1].cardCenter.x);
    const { x, y } = card.cardCenter;
    const solved = timelineDragSolveFromDiagramPoint(x, y, node, i, getConnectorLineVertices(node));
    expect(Math.abs(solved.t - card.ratio) * node.width!).toBeLessThanOrEqual(5);
  }
  const roadmap = { type: TIMELINE_NODE_TYPE, id: "r", ...timelinePresetProps("roadmap", "r", center) };
  const entries = layoutTimelineEntriesAbs(roadmap);
  expect(entries).toHaveLength(9);
  for (const [i, card] of entries.entries()) {
    expect(card.anchor.x).toBeCloseTo(card.cardCenter.x);
    expect(card.anchor.y).toBeCloseTo(center.y + (Math.floor(i / 3) - 1) * 220);
    const column = i >= 3 && i < 6 ? 2 - i % 3 : i % 3;
    expect(card.anchor.x).toBeCloseTo(entries[column].anchor.x);
  }
});
