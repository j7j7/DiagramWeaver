import { expect, test } from "@playwright/test";
import { arrowLineSpec } from "@/lib/arrow-line";
import { resolveTimelineIcon, timelineIcons } from "@/lib/timeline-icons";
import { shiftHueOfColor } from "@/lib/color-shift";
import { themeManager } from "@/lib/theme-manager";
import { buildSyntheticTimelineEntryCardNode } from "@/lib/timeline-styling";
import { parseDiagramJson } from "@/lib/schemas";
import { connectorLinePointBounds, getConnectorLineVertices } from "@/lib/line-curve-path";
import {
  insertTimelineEntryNearArcRatio,
  layoutTimelineEntriesAbs,
  timelineDragSolveFromDiagramPoint,
  TIMELINE_NODE_TYPE,
} from "@/lib/timeline-layout";
import { applyRoadmapPath, ROADMAP_PATHS } from "@/lib/roadmap-paths";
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

test("roadmap path changes preserve the center, ordering and content of editable stations", () => {
  const original = { type: TIMELINE_NODE_TYPE, id: "r", ...timelinePresetProps("roadmap", "r", center) };
  const entries = original.timelineEntries!;
  let node = { ...original, timelineEntries: [...entries].reverse() } as DiagramNodeData;
  for (const { id } of ROADMAP_PATHS) {
    node = applyRoadmapPath(node, id);
    const vertices = getConnectorLineVertices(node);
    const bounds = connectorLinePointBounds(vertices);
    expect((bounds.minX + bounds.maxX) / 2).toBeCloseTo(center.x);
    expect((bounds.minY + bounds.maxY) / 2).toBeCloseTo(center.y);
    if (id === "semicircle") {
      expect(vertices[0].x).toBeCloseTo(bounds.minX);
      expect(vertices.at(-1)!.x).toBeCloseTo(bounds.minX);
      expect(bounds.maxY - bounds.minY).toBeCloseTo(2 * (bounds.maxX - bounds.minX));
    }
    const cards = layoutTimelineEntriesAbs(node);
    expect(cards).toHaveLength(entries.length);
    for (const [i, card] of cards.entries()) {
      expect(node.timelineEntries![i]).toEqual({ ...entries[i], t: card.ratio });
      for (const other of cards.slice(0, i)) {
        expect(Math.abs(card.cardCenter.x - other.cardCenter.x) >= card.cardW ||
          Math.abs(card.cardCenter.y - other.cardCenter.y) >= card.cardH).toBe(true);
      }
    }
    const restored = parseDiagramJson(JSON.parse(JSON.stringify({ nodes: [node] }))).nodes[0];
    expect(getConnectorLineVertices(restored)).toEqual(vertices);
    expect(restored.timelineEntries).toEqual(node.timelineEntries);
  }
  const locked = { ...node, locked: true };
  expect(applyRoadmapPath(locked, "arc")).toBe(locked);
});

test("themed roadmap callouts keep the selected hue step when changing path", () => {
  const ocean = themeManager.getThemes().find((theme) => theme.name === "Ocean Blue")!;
  const node = { id: "road", type: TIMELINE_NODE_TYPE, ...timelinePresetProps("roadmap", "road", center) };
  const themed = themeManager.applyThemeToItem(node, ocean, { chartSeriesHueStepDegrees: 42 }) as DiagramNodeData;
  const wave = applyRoadmapPath(themed, "wave");
  for (const [i, entry] of wave.timelineEntries!.entries()) {
    const card = buildSyntheticTimelineEntryCardNode(wave, entry, i, 166, 72);
    expect(card.borderColor).toBe(shiftHueOfColor(ocean.properties.borderColor!, i * 42));
    expect(card.backgroundStyle).toBe("none");
    expect(card.label).toBe(node.timelineEntries![i].label);
  }
});

test("explicitly hidden icons survive JSON reloads while older markers keep their default flag", () => {
  const chart = arrowLineSpec("history");
  chart.items[0].icon = "none";
  const roadmap = { id: "road", type: TIMELINE_NODE_TYPE, ...timelinePresetProps("roadmap", "road", center) };
  roadmap.timelineEntries![0].icon = "none";
  delete roadmap.timelineEntries![1].icon;
  const nodes = [roadmap, { id: "arrow", type: "generic.chart.arrow", chart }];
  const [road, arrow] = parseDiagramJson(JSON.parse(JSON.stringify({ nodes }))).nodes;
  const moved = applyRoadmapPath(road, "semicircle");
  expect(resolveTimelineIcon(moved.timelineEntries![0].icon)).toBeNull();
  expect(resolveTimelineIcon(moved.timelineEntries![1].icon)).toBe(timelineIcons.Flag);
  if (arrow.chart?.kind !== "arrow") throw new Error("Expected an arrow chart");
  expect(resolveTimelineIcon(arrow.chart.items[0].icon)).toBeNull();
  expect(resolveTimelineIcon(arrow.chart.items[1].icon)).toBe(timelineIcons.Target);
});
