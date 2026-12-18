"use client";

import React from "react";
import type { DiagramNodeData } from "@/lib/types";
import { connectionStrokeDashFromLineType } from "@/lib/utils";
import {
  connectorLinePathD,
  curveBoundsExpanded,
  flattenConnectorStroke,
  getConnectorLineVertices,
  isConnectorLineGeometryClosed,
  linePathTangentAtEnd,
  linePathTangentAtStart,
  pointAtLengthRatio,
  type LinePathStyle,
} from "@/lib/line-curve-path";
import { useSvgGradient } from "@/hooks/use-svg-gradient";
import {
  layoutTimelineEntriesAbs,
  projectDiagramPointToTimelineStrokeRatio,
  sideMultiplier,
  unitNormalAtRatio,
} from "@/lib/timeline-layout";
import { RoadmapTrack, TimelineMarker, timelineMarkerColor } from "./timeline-markers";
import { renderConnectorLineCapSvg } from "@/components/diagram/shapes/line";

function diagramCoordsFromTimelineSvgClick(
  e: React.MouseEvent,
  svgEl: SVGSVGElement,
  expanded: { minX: number; minY: number },
): { x: number; y: number } | null {
  const pt = svgEl.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const ctm = svgEl.getScreenCTM();
  if (!ctm) return null;
  const loc = pt.matrixTransform(ctm.inverse());
  return { x: loc.x + expanded.minX, y: loc.y + expanded.minY };
}

function normalizeTwoColors(value: unknown, fallbackA: string, fallbackB: string): [string, string] {
  if (Array.isArray(value)) {
    const vals = value.filter((v): v is string => typeof v === "string" && v.length > 0);
    if (vals.length >= 2) return [vals[0], vals[1]];
    if (vals.length === 1) return [vals[0], vals[0]];
  }
  return [fallbackA, fallbackB];
}

export interface TimelineShapeProps {
  node: DiagramNodeData & {
    __localStartPos?: { x: number; y: number };
    __localEndPos?: { x: number; y: number };
    __localControlPoints?: { x: number; y: number }[];
  };
  onClick?: (e: React.MouseEvent, node: DiagramNodeData) => void;
  onContextMenu?: (e: React.MouseEvent, node: DiagramNodeData) => void;
  /** Editor: spine right-click with arc ratio for “add card” insert position */
  onTimelineSpineContextMenu?: (e: React.MouseEvent, arcRatio: number) => void;
  onEditMarker?: (id: string) => void;
  onSpinePointerDown?: (e: React.PointerEvent) => void;
  slideColorTransition?: string;
}

/** Spine, ticks, connector stems, and anchor dots. Card bodies render in `diagram-node` via `MindmapNodeShape` (same HTML stack as palette shapes). */
export function TimelineShape({
  node,
  onClick,
  onContextMenu,
  onTimelineSpineContextMenu,
  onEditMarker,
  onSpinePointerDown,
  slideColorTransition,
}: TimelineShapeProps) {
  const vertices = getConnectorLineVertices(node as DiagramNodeData);
  const startPos = vertices[0];
  const endPos = vertices[vertices.length - 1];
  const closed = isConnectorLineGeometryClosed(node as DiagramNodeData);
  const linePathStyle = (node as DiagramNodeData & { linePathStyle?: LinePathStyle }).linePathStyle;
  const lineSmoothJoints = (node as DiagramNodeData & { lineSmoothJoints?: boolean }).lineSmoothJoints === true;
  const pathD = connectorLinePathD(vertices, linePathStyle, lineSmoothJoints);

  const nodeAny = node as DiagramNodeData & {
    lineColorStyle?: "solid" | "gradient";
    lineColors?: string[];
    lineGradientAngle?: number;
  };
  const lineColor = node.lineColor || "#6b7280";
  const lineColorStyleVs = (nodeAny.lineColorStyle || "solid") as "solid" | "gradient";
  const needsLineBodyGradient =
    lineColorStyleVs === "gradient" && Array.isArray(nodeAny.lineColors) && nodeAny.lineColors.length >= 2;
  const [lineGradStart, lineGradEnd] = normalizeTwoColors(nodeAny.lineColors, lineColor, lineColor);
  const { defs: lineGradientDefs, lineStrokeRef } = useSvgGradient({
    colors: [lineGradStart],
    angle: nodeAny.lineGradientAngle ?? 135,
    lineColors: needsLineBodyGradient ? [lineGradStart, lineGradEnd] : undefined,
    lineAngle: nodeAny.lineGradientAngle ?? 135,
    enabled: needsLineBodyGradient,
  });
  const lineBodyPaint = needsLineBodyGradient ? (lineStrokeRef ?? lineColor) : lineColor;

  const actualStrokeWidth = typeof node.lineThickness === "number" ? node.lineThickness : 2.5;
  const lineType = (node as DiagramNodeData & { lineType?: string }).lineType || "solid";
  const dash = connectionStrokeDashFromLineType(actualStrokeWidth, lineType as "solid" | "dashed" | "dotted");

  const connectorW =
    typeof node.timelineConnectorWidth === "number" ? node.timelineConnectorWidth : Math.max(1.5, actualStrokeWidth * 0.85);
  const dotR = typeof node.timelineDotRadius === "number" ? node.timelineDotRadius : 5;

  const nodeX = node.x ?? curveBoundsExpanded(vertices, 20, linePathStyle, lineSmoothJoints).minX;
  const nodeY = node.y ?? curveBoundsExpanded(vertices, 20, linePathStyle, lineSmoothJoints).minY;

  const layouts = layoutTimelineEntriesAbs(node);
  const road = node.timelineVariant === "roadmap"
    ? flattenConnectorStroke(vertices, linePathStyle, lineSmoothJoints) : null;
  const stations = node.timelineVariant
    ? [...layouts].sort((a, b) => a.ratio - b.ratio).map((layout, rank) => {
        const entry = node.timelineEntries![layout.entryIndex];
        return { layout, entry, ratio: layout.ratio, color: timelineMarkerColor(node, entry, rank) };
      })
    : null;
  const sections = Math.max(0, Math.floor(node.timelineSections ?? 0));

  const expanded = curveBoundsExpanded(
    vertices,
    Math.max(36, actualStrokeWidth * 3 + 28),
    linePathStyle,
    lineSmoothJoints,
  );
  for (const L of layouts) {
    expanded.minX = Math.min(expanded.minX, L.cardCenter.x - L.cardW / 2 - 8);
    expanded.maxX = Math.max(expanded.maxX, L.cardCenter.x + L.cardW / 2 + 8);
    expanded.minY = Math.min(expanded.minY, L.cardCenter.y - L.cardH / 2 - 8);
    expanded.maxY = Math.max(expanded.maxY, L.cardCenter.y + L.cardH / 2 + 8);
  }

  const svgMinX = expanded.minX - nodeX;
  const svgMinY = expanded.minY - nodeY;
  const svgWidth = Math.max(1, expanded.maxX - expanded.minX);
  const svgHeight = Math.max(1, expanded.maxY - expanded.minY);

  const tangentStart = linePathTangentAtStart(vertices, linePathStyle);
  const tangentEnd = linePathTangentAtEnd(vertices, linePathStyle);
  const angleToStartCap = tangentStart + 180;
  const startCap = (node as DiagramNodeData & { startCap?: string }).startCap || "none";
  const endCap = (node as DiagramNodeData & { endCap?: string }).endCap || "none";
  const capSize = 10;
  const relStartX = startPos.x - nodeX;
  const relStartY = startPos.y - nodeY;
  const relEndX = endPos.x - nodeX;
  const relEndY = endPos.y - nodeY;

  return (
    <div
      style={{
        position: "absolute",
        left: `${svgMinX}px`,
        top: `${svgMinY}px`,
        width: `${svgWidth}px`,
        height: `${svgHeight}px`,
        pointerEvents: "none",
      }}
    >
      <svg
        data-node-id={node.id}
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        style={{ overflow: "visible", pointerEvents: node.timelineVariant ? "none" : "auto" }}
      >
        <g transform={`translate(${-(nodeX + svgMinX)}, ${-(nodeY + svgMinY)})`}>
          {lineGradientDefs}
          <path
            d={pathD}
            fill="none"
            stroke="transparent"
            strokeWidth={Math.max(22, node.timelineVariant ? actualStrokeWidth + 6 : actualStrokeWidth * 4)}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ pointerEvents: "stroke", cursor: onClick ? "pointer" : undefined }}
            onPointerDown={(e) => onSpinePointerDown?.(e)}
            onClick={(e) => {
              e.stopPropagation();
              onClick?.(e as any, node);
            }}
            onContextMenu={(e) => {
              e.stopPropagation();
              e.preventDefault();
              const svg = (e.currentTarget as SVGGraphicsElement).ownerSVGElement as SVGSVGElement | null;
              if (svg && onTimelineSpineContextMenu) {
                let arcRatio = 0.5;
                const d = diagramCoordsFromTimelineSvgClick(e, svg, expanded);
                if (d) {
                  arcRatio = projectDiagramPointToTimelineStrokeRatio(
                    d.x,
                    d.y,
                    vertices,
                    linePathStyle,
                    lineSmoothJoints,
                  );
                }
                onTimelineSpineContextMenu(e as any, arcRatio);
              } else {
                onContextMenu?.(e as any, node);
              }
            }}
          />
          <path
            d={pathD}
            fill="none"
            stroke={lineBodyPaint}
            strokeWidth={actualStrokeWidth}
            strokeLinecap={dash.strokeLinecap ?? "round"}
            strokeLinejoin="round"
            strokeDasharray={dash.strokeDasharray}
            vectorEffect={node.timelineVariant ? undefined : "non-scaling-stroke"}
            className="pointer-events-none"
            style={slideColorTransition !== undefined ? { transition: slideColorTransition } : undefined}
          />

          {sections >= 2 &&
            Array.from({ length: sections - 1 }, (_, j) => {
              const r = (j + 1) / sections;
              const p = pointAtLengthRatio(vertices, r, linePathStyle, lineSmoothJoints);
              const { nx, ny } = unitNormalAtRatio(vertices, r, linePathStyle, lineSmoothJoints);
              const tick = 10;
              const m = sideMultiplier("below");
              const x1 = p.x + nx * m * tick * 0.2;
              const y1 = p.y + ny * m * tick * 0.2;
              const x2 = p.x - nx * m * tick;
              const y2 = p.y - ny * m * tick;
              return (
                <line
                  key={`sec-${j}`}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={lineColor}
                  strokeWidth={1}
                  opacity={0.45}
                  className="pointer-events-none"
                />
              );
            })}

          {road && stations && (
            <RoadmapTrack path={pathD} width={actualStrokeWidth} stations={stations}
              start={startPos} end={endPos} base={lineBodyPaint}
              markerRadius={dotR} pointAt={(ratio) => pointAtLengthRatio(road, ratio)} />
          )}
          {stations ? stations.map(({ layout, entry, color }) => (
            <TimelineMarker key={entry.id} node={node} entry={entry} layout={layout} color={color}
              radius={dotR} connectorWidth={connectorW} onEdit={onEditMarker} />
          )) : layouts.map((L) => {
            const mult = sideMultiplier(L.side);
            const { nx, ny } = unitNormalAtRatio(vertices, L.ratio, linePathStyle, lineSmoothJoints);
            const offsetPxSpine = node.timelineOffsetPx ?? 44;
            const entries = node.timelineEntries ?? [];
            const entry = entries[L.entryIndex];
            const extra =
              entry && typeof entry.cardNormalOffsetPx === "number" && Number.isFinite(entry.cardNormalOffsetPx)
                ? entry.cardNormalOffsetPx
                : 0;
            const arm = Math.max(dotR * 0.35, dotR + offsetPxSpine * 0.45 + extra);
            const stemEnd = {
              x: L.anchor.x + nx * mult * arm,
              y: L.anchor.y + ny * mult * arm,
            };

            return (
              <g key={L.entryId}>
                <line
                  x1={L.anchor.x}
                  y1={L.anchor.y}
                  x2={stemEnd.x}
                  y2={stemEnd.y}
                  stroke={lineBodyPaint}
                  strokeWidth={connectorW}
                  strokeLinecap="round"
                  className="pointer-events-none"
                />

                <circle cx={L.anchor.x} cy={L.anchor.y} r={dotR} fill={lineBodyPaint} className="pointer-events-none" />
              </g>
            );
          })}
        </g>
        {!closed &&
          renderConnectorLineCapSvg(
            (startCap || "none") as "none" | "arrow" | "dot" | "square",
            relStartX - svgMinX,
            relStartY - svgMinY,
            angleToStartCap,
            lineBodyPaint,
            capSize,
          )}
        {!closed &&
          renderConnectorLineCapSvg(
            (endCap || "none") as "none" | "arrow" | "dot" | "square",
            relEndX - svgMinX,
            relEndY - svgMinY,
            tangentEnd,
            lineBodyPaint,
            capSize,
          )}
      </svg>
    </div>
  );
}
