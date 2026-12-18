import type { DiagramNodeData, TimelineEntryData } from "@/lib/types";
import { projectDiagramPointToTimelineStrokeRatio } from "@/lib/timeline-layout";

type Variant = NonNullable<DiagramNodeData["timelineVariant"]>;

export function timelinePaletteVariant(type: string): Variant | undefined {
  switch (type) {
    case "generic.object.milestone-timeline": return "milestone";
    case "generic.object.progression-timeline": return "progression";
    case "generic.object.roadmap-timeline": return "roadmap";
  }
}

type Step = [title: string, label: string, accent: string, marker: string | number];

const STEPS: Record<Variant, Step[]> = {
  milestone: [
    ["Discovery", "Interview teams and map their needs.", "#ea9415", 70],
    ["Design", "Test the first working prototype.", "#7961ce", 50],
    ["Pilot", "Invite early users to try the product.", "#287de0", 60],
    ["Launch", "Open access to all customers.", "#249fc7", 50],
    ["Growth", "Expand into new markets.", "#00ad7b", 70],
    ["Review", "Measure results and plan the next phase.", "#f34659", 90],
  ],
  progression: [
    ["Starting point", "Establish a baseline for measuring progress.", "#597cec", "Route"],
    ["Milestones", "Identify the key events along the way.", "#3395d8", "MapPin"],
    ["Objectives", "Set measurable goals for each stage.", "#32b77d", "ClipboardCheck"],
    ["Schedule", "Assign owners and agree on deadlines.", "#f3b71b", "Clock"],
    ["Feedback", "Review the results and adjust the plan.", "#ef791c", "Search"],
  ],
  roadmap: [
    ["Research", "Explore the market and identify a need.", "#dfa420", "Search"],
    ["Strategy", "Define the opportunity and build a case.", "#ee7646", "Briefcase"],
    ["Planning", "Set priorities and agree on a schedule.", "#d45179", "ClipboardList"],
    ["Team", "Bring the right people together.", "#8970c9", "Users"],
    ["Prototype", "Build and test a first version.", "#3a91d7", "Clapperboard"],
    ["Funding", "Secure the budget for delivery.", "#28a6bc", "Wallet"],
    ["Validation", "Verify quality and reliability.", "#59a864", "ShieldCheck"],
    ["Launch", "Release the product and track adoption.", "#a7a432", "ChartPie"],
    ["Expansion", "Reach new audiences and grow sales.", "#e5a822", "ChartColumn"],
  ],
};

/** Palette-only aliases become ordinary, fully editable timeline nodes. */
export function timelinePresetProps(
  variant: Variant, id: string, center: { x: number; y: number },
): Partial<DiagramNodeData> {
  const milestone = variant === "milestone";
  const roadmap = variant === "roadmap";
  const width = milestone ? 920 : roadmap ? 800 : 780;
  const origin = { x: center.x - width / 2, y: center.y - (roadmap ? 220 : 0) };
  const point = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const entries: TimelineEntryData[] = STEPS[variant].map(([title, label, borderColor, marker], i) => ({
    id: `${id}-te${i}`, title, label, borderColor,
    ...(variant !== "progression" && { year: String(2024 + i) }),
    ...(typeof marker === "number" ? { progress: marker } : { icon: marker }),
  }));
  const props: Partial<DiagramNodeData> = {
    ...origin, timelineVariant: variant,
    width, height: roadmap ? 440 : 100,
    startPos: point(0, 0), endPos: point(width, 0),
    lineColor: roadmap ? "#94a8bc" : "#dce1e7",
    lineThickness: milestone ? 20 : roadmap ? 30 : 12,
    timelineDistribution: "even", timelineCardSide: "alternate", timelineEntries: entries,
    timelineCardW: milestone ? 220 : 166,
    timelineCardH: milestone ? 104 : roadmap ? 72 : 80,
    timelineDotRadius: milestone ? 26 : roadmap ? 40 : 46,
    timelineOffsetPx: milestone ? 46 : 12,
    timelineConnectorWidth: 2,
    timelineCornerRadius: 0.32,
    borderStyle: milestone ? "solid" : "none",
    backgroundStyle: milestone ? "solid" : "none", backgroundColor: "#ffffff",
    shadow: milestone,
    textJustify: milestone ? "left" : "center", textColor: "#475569",
    fontSize: roadmap ? 12 : 13, lineHeight: 1.3,
  };
  if (!roadmap) return props;

  // Mirror the first bend for the return leg. Keep straight runs either side
  // of each turn so that the normals at all nine stations stay vertical.
  const bend = [
    [540, 0], [630, 0], [690, 0], [745, 15], [785, 55], [800, 110],
    [785, 165], [745, 205], [690, 220], [630, 220], [540, 220],
  ];
  const vertices = [
    point(60, 0),
    ...bend.map(([x, y]) => point(x, y)),
    ...bend.map(([x, y]) => point(width - x, 220 + y)),
    point(740, 440),
  ];
  return {
    ...props, linePathStyle: "curved", lineControlPoints: vertices.slice(1, -1),
    startPos: vertices[0], endPos: vertices.at(-1), timelineDistribution: "manual",
    timelineEntries: entries.map((entry, i) => {
      const row = Math.floor(i / 3);
      const column = row === 1 ? 2 - i % 3 : i % 3;
      const p = point(220 + column * 180, row * 220);
      return { ...entry, t: projectDiagramPointToTimelineStrokeRatio(p.x, p.y, vertices, "curved") };
    }),
  };
}
