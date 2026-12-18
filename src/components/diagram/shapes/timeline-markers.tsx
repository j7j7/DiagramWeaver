"use client";

import React from "react";
import {
  Briefcase, ChartColumn, ChartPie, Check, Clapperboard, ClipboardCheck, ClipboardList,
  Clock, Flag, MapPin, Rocket, Route, Search, ShieldCheck, Target, Users, Wallet,
} from "lucide-react";
import type { DiagramNodeData, TimelineEntryData } from "@/lib/types";
import type { TimelineEntryLayoutAbs } from "@/lib/timeline-layout";
import { processInk, processLabelColor } from "@/lib/process-chart-colors";
import { applyTimelineSequentialHuesToMergedVisual } from "@/lib/timeline-hues";

export const timelineIcons = {
  Route, MapPin, ClipboardCheck, Clock, Search, Briefcase, ClipboardList, Users,
  Clapperboard, Wallet, ShieldCheck, ChartPie, ChartColumn, Rocket, Target, Flag, Check,
};

export function timelineMarkerColor(node: DiagramNodeData, entry: TimelineEntryData, rank: number) {
  const borderColor = entry.borderColor ?? node.borderColor ?? "#397ed7";
  return applyTimelineSequentialHuesToMergedVisual(node, rank, { borderColor }).borderColor as string;
}

export function TimelineMarker({ node, layout, entry, color, radius, connectorWidth, onEdit }: {
  node: DiagramNodeData;
  layout: TimelineEntryLayoutAbs;
  entry: TimelineEntryData;
  color: string;
  radius: number;
  connectorWidth: number;
  onEdit?: (id: string) => void;
}) {
  const { anchor, cardCenter } = layout;
  const dx = cardCenter.x - anchor.x;
  const dy = cardCenter.y - anchor.y;
  const length = Math.hypot(dx, dy) || 1;
  const milestone = node.timelineVariant === "milestone";
  const roadmap = node.timelineVariant === "roadmap";
  const Icon = entry.icon && Object.hasOwn(timelineIcons, entry.icon)
    ? timelineIcons[entry.icon as keyof typeof timelineIcons] : Flag;
  const themed = node.timelineCardFillMode === "theme-hues";
  const ink = themed ? processInk(color, "#ffffff") : "white";
  const size = radius * (roadmap ? 0.94 : 0.8);
  const yearOffset = radius + 19 + 17 * Math.abs(dx / length);
  return (
    <g transform={`translate(${anchor.x} ${anchor.y})`} pointerEvents="none">
      {milestone && (
        <line x2={Math.abs(dx) < layout.cardW / 2 ? 0 : dx} y2={dy} stroke={color} strokeWidth={connectorWidth} strokeDasharray="6 5" />
      )}
      <g
        style={{ pointerEvents: onEdit ? "visiblePainted" : "none", cursor: onEdit ? "pointer" : undefined }}
        onPointerDown={onEdit ? (e) => e.stopPropagation() : undefined}
        onClick={onEdit ? (e) => { e.stopPropagation(); onEdit(entry.id); } : undefined}
      >
        {onEdit && <title>Edit {entry.title || "milestone"}</title>}
        <circle r={radius} fill={roadmap ? color : "white"}
          stroke={milestone || roadmap ? "none" : color} strokeWidth={3}
          style={milestone || roadmap ? { filter: "drop-shadow(0 4px 5px #0f172a30)" } : undefined} />
        <circle r={radius * (roadmap ? 0.79 : 0.83)} fill={roadmap ? "white" : color} />
        {milestone ? (
          <text textAnchor="middle" dominantBaseline="central" fontSize={radius * 0.48} fontWeight={700} fill={ink}>
            {Math.round(entry.progress ?? 0)}%
          </text>
        ) : (
          <Icon x={-size / 2} y={-size / 2} size={size} strokeWidth={1.5}
            color={roadmap ? (themed ? processLabelColor(color) : "#344155") : ink} />
        )}
        {roadmap && entry.year && (
          <text x={-dx / length * yearOffset} y={-dy / length * yearOffset}
            fill={themed ? processLabelColor(color) : color} fontWeight={700} fontSize={22} textAnchor="middle" dominantBaseline="central">
            {entry.year}
          </text>
        )}
      </g>
    </g>
  );
}

/** Paint the existing curve in arc-length intervals, even after users move its control points. */
export function RoadmapTrack({ path, width, stations, start, end, base, pointAt, markerRadius }: {
  path: string;
  width: number;
  markerRadius: number;
  stations: { ratio: number; color: string; layout: TimelineEntryLayoutAbs }[];
  start: { x: number; y: number };
  end: { x: number; y: number };
  base: string;
  pointAt: (ratio: number) => { x: number; y: number };
}) {
  return (
    <g pointerEvents="none">
      {stations.map(({ ratio, color }, i) => {
        const next = stations[i + 1]?.ratio ?? 1;
        return next > ratio && (
          <path key={i} d={path} pathLength={1} fill="none" stroke={color} strokeWidth={width}
            strokeDasharray={`${next - ratio} 1`} strokeDashoffset={-ratio} />
        );
      })}
      <path d={path} fill="none" stroke="white" strokeOpacity={0.15} strokeWidth={width * 0.55} />
      {[0, ...stations.map((station) => station.ratio)].map((from, i) => {
        const to = stations[i]?.ratio ?? 1;
        const mid = (from + to) / 2;
        if (to - from < 0.045) return null;
        const p = pointAt(mid);
        const q = pointAt(mid + 0.002);
        const angle = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI;
        return <path key={i} transform={`translate(${p.x} ${p.y}) rotate(${angle}) scale(${width / 30})`}
          d="M-4 -6 L4 0 L-4 6 L-2 0 Z" fill="#0f172a" fillOpacity={0.32} />;
      })}
      {[start, end].map(({ x, y }, i) => {
        // “Space cards start → end” puts interactive markers on the end caps.
        if (stations.some(({ layout: { anchor } }) => Math.hypot(x - anchor.x, y - anchor.y) < 54 + markerRadius)) {
          return null;
        }
        const Icon = i === 0 ? Flag : Check;
        return (
          <g key={i} transform={`translate(${x} ${y})`}>
            <circle r={48} fill="white" stroke={base} strokeWidth={11} />
            <Icon size={40} x={-20} y={-20} color={base} />
          </g>
        );
      })}
    </g>
  );
}
