import { expect, test } from "@playwright/test";
import { ARROW_LINES, arrowLinePaint, arrowLinePaletteProps, arrowLinePaletteVariant, arrowLineSpec } from "@/lib/arrow-line";
import { deleteArrowItemAt, insertArrowItemAt, moveArrowItem } from "@/lib/arrow-chart-ops";
import { defaultArrowChartSpec, isSquareChartNodeType } from "@/lib/chart-node";
import { parseDiagramJson } from "@/lib/schemas";
import { ARROW_LINE_VARIANTS, type DiagramNodeData } from "@/lib/types";
import { themeManager } from "@/lib/theme-manager";
import { shiftHueOfColor } from "@/lib/color-shift";

const type = "generic.chart.arrow";

test("arrow line presets round-trip through the arrow chart schema without the circular size constraint", () => {
  expect(isSquareChartNodeType(type, defaultArrowChartSpec())).toBe(true);
  expect(arrowLinePaletteVariant("generic.object.arrow-chart")).toBeUndefined();
  for (const variant of ARROW_LINE_VARIANTS) {
    expect(arrowLinePaletteVariant(`generic.object.${ARROW_LINES[variant].slug}`)).toBe(variant);
    const node = { id: variant, type, ...arrowLinePaletteProps(variant, { x: 480, y: 250 }) };
    const saved = parseDiagramJson(JSON.parse(JSON.stringify({ nodes: [node] }))).nodes[0];
    expect(saved.chart).toEqual(node.chart);
    expect(saved.width).toBeGreaterThan(saved.height!);
    expect(isSquareChartNodeType(saved.type, saved.chart)).toBe(false);
  }
});

test("arrow line style changes and segment edits preserve item IDs, icons, colours and descriptions", () => {
  const original = arrowLineSpec("pins");
  const moved = moveArrowItem({ ...original, lineVariant: "history" }, 0, 2);
  expect(moved.items[2]).toEqual(original.items[0]);
  const added = insertArrowItemAt(moved, 1);
  expect(added.items).toHaveLength(original.items.length + 1);
  expect(deleteArrowItemAt(added, 1)).toEqual(moved);
  expect(moved.lineVariant).toBe("history");
});

test("themes replace preset colours and preserve the hue step across edits and JSON reload", () => {
  const ocean = themeManager.getThemes().find((theme) => theme.name === "Ocean Blue")!;
  for (const variant of ARROW_LINE_VARIANTS) {
    const chart = arrowLineSpec(variant);
    const themed = themeManager.applyThemeToItem({ id: variant, type, chart }, ocean, {
      hueShiftDegrees: 30, chartSeriesHueStepDegrees: 48,
    }) as DiagramNodeData;
    const saved = parseDiagramJson(JSON.parse(JSON.stringify({ nodes: [themed] }))).nodes[0];
    if (saved.chart?.kind !== "arrow") throw new Error("Expected an arrow chart");
    expect(saved.chart.items[0].icon).toBe(chart.items[0].icon);
    expect(saved.chart.items[0].title).toBe(chart.items[0].title);
    expect(saved.chart.items[0].fill).toBeUndefined();
    const expanded = insertArrowItemAt(saved.chart, 1);
    const first = shiftHueOfColor(ocean.properties.borderColor!, 30);
    for (let i = 0; i < expanded.items.length; i++) {
      expect(arrowLinePaint(expanded, i).fill).toBe(shiftHueOfColor(first, 48 * i));
    }
    expanded.items[1].fill = "#aa5588";
    expect(arrowLinePaint(expanded, 1).fill).toBe("#aa5588");
    expect(arrowLinePaint(expanded, 2).fill).toBe(shiftHueOfColor(first, 96));
  }
});

test("gradient themes shift both stops for the icon and segment paints", () => {
  const theme = themeManager.getThemes().find((t) => t.name === "Sunset Orange")!;
  const node = themeManager.applyThemeToItem({ id: "pins", type, chart: arrowLineSpec("pins") }, theme) as DiagramNodeData;
  if (node.chart?.kind !== "arrow") throw new Error("Expected an arrow chart");
  const first = arrowLinePaint(node.chart, 0);
  const second = arrowLinePaint(node.chart, 1);
  expect(first.fillStyle).toBe("gradient");
  expect(first.fillStart).not.toBe(first.fill);
  expect(second.fill).toBe(shiftHueOfColor(first.fill, 36));
  expect(second.fillStart).toBe(shiftHueOfColor(first.fillStart, 36));
});
