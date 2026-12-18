import { ARROW_LINE_VARIANTS, type ArrowLineVariant, type DiagramNodeData, type NodeChartSpecArrow } from "@/lib/types";
import { resolveArrowColorMode, resolveArrowFillStyle, resolveArrowHueStepDeg, segmentColorsFor } from "@/lib/arrow-chart-layout";
import { newChartSliceId } from "@/lib/grid-chart-layout";

export const ARROW_LINES: Record<ArrowLineVariant, { name: string; slug: string; colors: string[]; height: number; icons?: boolean }> = {
  ribbon: { name: "Split ribbon", slug: "arrow-line-chart", height: 150,
    colors: ["#ec9a24", "#ea6470", "#668bea", "#69637a", "#36ad88"] },
  chevrons: { name: "Chevrons", slug: "chevron-arrows", height: 110,
    colors: ["#488ae6", "#32b28b", "#7162c9", "#e8a328", "#e76274"] },
  callouts: { name: "Callouts", slug: "arrow-milestones", height: 190,
    colors: ["#578fe2", "#2fb48f", "#f2b537", "#e36a73"] },
  pins: { icons: true, name: "Map pins", slug: "pin-timeline", height: 260,
    colors: ["#efb717", "#f67619", "#e91579", "#04bacc", "#6343b9", "#a92dea"] },
  history: { icons: true, name: "History", slug: "history-timeline", height: 290,
    colors: ["#039fda", "#ba29bd", "#ed2570", "#27bd74", "#eeac0c"] },
  rising: { name: "Rising steps", slug: "rising-arrows", height: 240,
    colors: ["#5046af", "#526ad8", "#168bcf", "#0ca49f", "#159361"] },
  folded: { name: "Folded ribbon", slug: "folded-ribbon", height: 270, icons: true,
    colors: ["#8bbb35", "#2ab98c", "#1fc0cc", "#329bd4"] },
  staggered: { name: "Staggered arrows", slug: "staggered-arrows", height: 300, icons: true,
    colors: ["#98c735", "#2cc89c", "#22bfd1", "#339fda", "#3979d0"] },
  circles: { name: "Circle steps", slug: "circle-steps", height: 270, icons: true,
    colors: ["#92bd38", "#40b295", "#536f9e"] },
};

export function arrowLinePaletteVariant(type: string) {
  return ARROW_LINE_VARIANTS.find((key) => type === `generic.object.${ARROW_LINES[key].slug}`);
}

const STEPS = [
  ["Research", "Learn what customers need.", "Search"],
  ["Plan", "Set goals and agree on a schedule.", "Target"],
  ["Design", "Turn ideas into prototypes.", "Briefcase"],
  ["Build", "Develop and test the product.", "ClipboardCheck"],
  ["Launch", "Release to the first customers.", "Rocket"],
  ["Review", "Measure results and refine.", "ChartColumn"],
];

export function arrowLineSpec(lineVariant: ArrowLineVariant): NodeChartSpecArrow {
  const details = ARROW_LINES[lineVariant].icons;
  return {
    kind: "arrow", lineVariant,
    items: ARROW_LINES[lineVariant].colors.map((fill, index) => {
      const [title, subtitle, icon] = STEPS[index];
      return {
        id: newChartSliceId(), fill, icon,
        title: lineVariant === "history" ? String(2025 + index) : title,
        ...(details && { subtitle: lineVariant === "history" ? title + " — " + subtitle : subtitle }),
      };
    }),
  };
}

export function arrowLinePaletteProps(variant: ArrowLineVariant, center: { x: number; y: number }): Partial<DiagramNodeData> {
  const width = variant === "pins" ? 960 : 820;
  const height = ARROW_LINES[variant].height;
  return {
    chart: arrowLineSpec(variant), width, height,
    x: center.x - width / 2, y: center.y - height / 2,
    shadow: false, highlightAnim: false,
    textColor: undefined,
  };
}

export function arrowLinePaint(chart: NodeChartSpecArrow, index: number) {
  const item = chart.items[index];
  if (chart.segmentFill) {
    return segmentColorsFor(item, index, chart.items.length, chart.segmentFill,
      chart.segmentFillStart ?? chart.segmentFill, resolveArrowColorMode(chart),
      resolveArrowHueStepDeg(chart), resolveArrowFillStyle(chart));
  }
  const colors = ARROW_LINES[chart.lineVariant ?? "ribbon"].colors;
  const fill = item?.fill ?? colors[index % colors.length];
  return { fill, fillStart: fill, fillStyle: "solid" as const };
}
