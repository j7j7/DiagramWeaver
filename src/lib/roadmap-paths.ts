import type { DiagramNodeData, TimelineEntryData } from "@/lib/types";
import { connectorLinePointBounds, getConnectorLineVertices } from "@/lib/line-curve-path";
import { projectDiagramPointToTimelineStrokeRatio, timelineEffectiveRatios } from "@/lib/timeline-layout";

export const ROADMAP_PATHS = [
  { id: "snake", label: "S curve", d: "M4 5H29a5.5 5.5 0 0 1 0 11H11a5.5 5.5 0 0 0 0 11H36" },
  { id: "semicircle", label: "Reverse C", d: "M14 3a13 13 0 0 1 0 26" },
  { id: "arc", label: "Arc", d: "M3 23Q20 -5 37 23" },
  { id: "valley", label: "Valley", d: "M3 9Q20 37 37 9" },
  { id: "wave", label: "Wave", d: "M3 16Q11 -4 20 16T37 16" },
  { id: "straight", label: "Straight", d: "M3 16H37" },
] as const;
export type RoadmapPath = (typeof ROADMAP_PATHS)[number]["id"];
type Point = { x: number; y: number };

/** Write normal editable line vertices. No path name to go stale after a manual edit. */
export function roadmapGeometry(path: RoadmapPath, center: Point, entries: TimelineEntryData[]) {
  const count = entries.length;
  let vertices: Point[];
  let ratios = entries.map((_, i) => (i + 1) / (count + 1));
  if (path === "snake") {
    const width = Math.max(800, 440 + (Math.ceil(count / 3) - 1) * 180);
    const bend = [
      [260, 0], [170, 0], [110, 0], [55, 15], [15, 55], [0, 110],
      [15, 165], [55, 205], [110, 220], [170, 220], [260, 220],
    ];
    vertices = [
      { x: 60, y: 0 },
      ...bend.map(([x, y]) => ({ x: width - x, y })),
      ...bend.map(([x, y]) => ({ x, y: 220 + y })),
      { x: width - 60, y: 440 },
    ];
    // Keep stations on the straight runs, even with unequal row counts.
    ratios = [];
    for (let row = 0; row < 3; row++) {
      const n = Math.floor((count + 2 - row) / 3);
      for (let i = 0; i < n; i++) {
        const x = width / 2 + (i - (n - 1) / 2) * 180 * (row === 1 ? -1 : 1);
        ratios.push(projectDiagramPointToTimelineStrokeRatio(x, row * 220, vertices, "curved"));
      }
    }
  } else {
    const length = Math.max(720, (count + 1) * 140);
    const samples = path === "straight" ? 1 : 16;
    vertices = Array.from({ length: samples + 1 }, (_, i) => {
      const u = i / samples;
      if (path === "straight") return { x: length * u, y: 0 };
      if (path === "wave") return { x: length * u, y: -95 * Math.sin(2 * Math.PI * u) };
      const sweep = path === "semicircle" ? Math.PI : Math.PI * 0.66;
      const angle = (u - 0.5) * sweep;
      const radius = length / sweep;
      const a = radius * Math.sin(angle);
      const b = radius * Math.cos(angle);
      return path === "semicircle" ? { x: b, y: a } : { x: a, y: path === "arc" ? -b : b };
    });
  }
  const bounds = connectorLinePointBounds(vertices);
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const x = center.x - width / 2;
  const y = center.y - height / 2;
  const points = vertices.map((p) => ({ x: x + p.x - bounds.minX, y: y + p.y - bounds.minY }));
  return {
    x, y, width, height: Math.max(100, height),
    startPos: points[0], endPos: points[points.length - 1],
    lineControlPoints: points.slice(1, -1),
    linePathStyle: path === "straight" ? "straight" as const : "curved" as const,
    timelineDistribution: "manual" as const,
    timelineEntries: entries.map((entry, i) => ({ ...entry, t: ratios[i] })),
  };
}

export function applyRoadmapPath(node: DiagramNodeData, path: RoadmapPath): DiagramNodeData {
  if (node.timelineVariant !== "roadmap" || node.locked) return node;
  const bounds = connectorLinePointBounds(getConnectorLineVertices(node));
  const center = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  const ratios = timelineEffectiveRatios(node);
  const entries = (node.timelineEntries ?? [])
    .map((entry, i) => ({ ...entry, t: ratios[i] }))
    .sort((a, b) => a.t - b.t)
    .map((entry) => {
      delete entry.cardSide;
      delete entry.cardNormalOffsetPx;
      return entry;
    });
  return { ...node, ...roadmapGeometry(path, center, entries) };
}
