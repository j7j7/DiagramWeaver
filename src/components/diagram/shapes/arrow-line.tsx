"use client";

import React, { useId, useState } from "react";
import type { ArrowChartItem, DiagramNodeData, NodeChartSpecArrow, RichTextRun } from "@/lib/types";
import { processInk, processLabelColor } from "@/lib/process-chart-colors";
import { lerpColors, shiftHueOfColor } from "@/lib/color-shift";
import { arrowLinePaint } from "@/lib/arrow-line";
import { normalizeArrowItems } from "@/lib/arrow-chart-layout";
import { labelToRuns } from "@/lib/rich-text";
import { resolveGlobalVariablesInRuns } from "@/lib/global-properties";
import { buildGridChartInlineTextNode } from "@/lib/grid-chart-rich-node";
import {
  chartSegmentPopAnimationStyle, chartSegmentPopKeyframesCss, type ChartSlideStagger,
} from "@/lib/chart-presentation-stagger";
import { useGlobalProperties, useGlobalVariableContext } from "../global-properties-context";
import { TextboxRichEditor } from "../textbox-rich-editor";
import { TextboxRichDisplay } from "../textbox-rich-display";
import { resolveTimelineIcon } from "@/lib/timeline-icons";

type Field = "title" | "subtitle";
interface LineProps {
  node: DiagramNodeData;
  chart: NodeChartSpecArrow;
  width: number;
  height: number;
  stagger?: ChartSlideStagger;
  onTextChange?: (id: string, field: Field, text: string, runs: RichTextRun[]) => void;
}

function Caption({ item, node, field, color, width, height, y, size, onTextChange }: {
  item: ArrowChartItem; field: Field; color: string; y: number; size: number;
} & Pick<LineProps, "node" | "width" | "height" | "onTextChange">) {
  const [editing, setEditing] = useState(false);
  const globals = useGlobalProperties();
  const context = useGlobalVariableContext();
  const rich = field === "title" ? item.richTitle : item.richSubtitle;
  const runs = rich?.length ? rich : labelToRuns(item[field] ?? "");
  const textNode = buildGridChartInlineTextNode(node, {
    labelColor: color,
    fontSize: Math.min(size, node.fontSize ?? size), fontWeight: field === "title" ? 650 : 400,
  });
  return (
    <foreignObject x={-width / 2} y={y - height / 2} width={width} height={height}
      style={{ overflow: editing ? "visible" : "hidden", pointerEvents: onTextChange ? "auto" : "none" }}>
      <div className="flex h-full w-full flex-col justify-center"
        onDoubleClick={(e) => {
          if (!onTextChange || editing) return;
          e.stopPropagation();
          setEditing(true);
        }}
        onPointerDown={(e) => { if (editing) e.stopPropagation(); }}>
        {editing ? (
          <div className="min-h-14 rounded border bg-background shadow-md" onClick={(e) => e.stopPropagation()}>
            <TextboxRichEditor node={{ ...textNode, textColor: "currentColor" }} runs={runs}
              submitOnOutsidePointerDown
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") setEditing(false); }}
              onSubmit={(text, next) => { setEditing(false); onTextChange?.(item.id, field, text, next); }} />
          </div>
        ) : (
          <TextboxRichDisplay node={textNode} runs={resolveGlobalVariablesInRuns(runs, globals, context)}
            onDoubleClick={() => {}} pointerEventsNone />
        )}
      </div>
    </foreignObject>
  );
}

/** All line variants share the arrow chart's ordered segments and text fields. */
export function ArrowLineContent({ node, chart, width, height: h, stagger, onTextChange }: LineProps) {
  const uid = "arrowline" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const items = normalizeArrowItems(chart.items);
  const variant = chart.lineVariant;
  const slot = width / items.length;
  const pins = variant === "pins";
  const history = variant === "history";
  const callouts = variant === "callouts";
  const ribbon = variant === "ribbon";
  const rising = variant === "rising";
  const folded = variant === "folded";
  const staggered = variant === "staggered";
  const circles = variant === "circles";
  const band = callouts ? Math.min(h * 0.2, slot * 0.24) : rising ? h * 0.44 : h;
  const tip = Math.min(band * 0.48, slot * 0.29);
  const inset = ribbon || pins || history || circles ? 0 : tip / 2;
  const w = (width - 2 * inset) / items.length;
  const size = Math.min(w / 160, circles ? h / 105 : pins || history || folded || staggered ? h / 238 : callouts ? h / 160 : band / 105);
  const rail = h * 0.5;
  return (
    <g fontFamily={node.fontFamily}>
      {stagger && <style>{chartSegmentPopKeyframesCss(uid + "in", uid + "out")}</style>}
      {items.map((item, i) => {
        const paint = arrowLinePaint(chart, i);
        const accent = paint.fill;
        const gradient = paint.fillStyle === "gradient";
        const gradientId = uid + "step" + i;
        const fill = gradient ? `url(#${gradientId})` : accent;
        const themed = !!chart.segmentFill;
        const hue = chart.colorMode === "hue-step" ? (chart.hueStepDeg ?? 0) * i : 0;
        const shift = (color?: string) => color && hue ? shiftHueOfColor(color, hue) : color;
        const preferred = shift(chart.segmentTextColor ?? node.textColor);
        const textNode = themed ? {
          ...node, textGlowColor: shift(node.textGlowColor), textOutlineColor: shift(node.textOutlineColor),
          textGlowBlur: Math.min(4, node.textGlowBlur ?? 0),
        } : node;
        const ink = item.textColor ?? (themed || folded || staggered || circles
          ? processInk(accent, preferred, gradient ? paint.fillStart : accent) : preferred ?? "#fff");
        const heading = processLabelColor(accent, themed ? preferred : undefined);
        const detail = lerpColors(heading, "#475569", 0.65);
        const surface = lerpColors(accent, "#ffffff", 0.94);
        const Icon = resolveTimelineIcon(item.icon);
        const detailed = Boolean(item.subtitle || item.richSubtitle?.length);
        const number = String(i + 1).padStart(2, "0");
        const r = Math.min(w * 0.36, h * (pins ? 0.19 : 0.205));
        const badgeY = r + 3 * size;
        const iconWidth = r * 0.72;
        const label = (field: Field, y: number, font: number, boxW: number, boxH: number, color = ink) =>
          (field === "title" || detailed) && (
            <Caption node={textNode} item={item} field={field} y={y} size={font * size}
              width={boxW} height={boxH} color={item.textColor ?? color} onTextChange={onTextChange} />
          );
        const stem = h * (i % 2 && !detailed ? 0.29 : 0.425);
        const gap = ribbon ? 0 : Math.min(w * 0.068, band * 0.24);
        const left = (-w + gap) / 2;
        const right = -left;
        const top = callouts ? h - band : rising ? (h - band) * (1 - i / (items.length - 1)) : 0;
        const notch = ribbon && i === 0 ? 0 : tip;
        const head = ribbon && i === items.length - 1 ? 0 : tip;
        const low = left - notch / 2;
        const high = right - head / 2;
        const path = `M${low} 0 H${high} L${high + head} ${band / 2} L${high} ${band} H${low} L${low + notch} ${band / 2}Z`;
        const x = inset + (i + 0.5) * w;
        return (
          <g key={item.id} transform={`translate(${x} 0)`}
            style={chartSegmentPopAnimationStyle(i, uid + "in", uid + "out", x, h / 2, stagger)}>
            {gradient && (
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor={paint.fillStart} />
                  <stop offset="1" stopColor={accent} />
                </linearGradient>
              </defs>
            )}
            {folded || staggered || circles ? (
              <ProcessStep variant={variant} w={w} h={h} tip={tip} index={i} number={number} Icon={Icon}
                fill={fill} accent={accent} ink={ink} heading={heading} detail={detail} surface={surface}
                label={label} detailed={detailed} />
            ) : pins || history ? (
              <>
                {history ? (
                  <g fill={fill}>
                    <path d={`M${-w * 0.48} ${badgeY} H${w * 0.48} V${h * 0.83} Q${w * 0.48} ${h * 0.86} ${w * 0.41} ${h * 0.88}
                      L${w * 0.07} ${h * 0.99} Q0 ${h * 1.01} ${-w * 0.07} ${h * 0.99}
                      L${-w * 0.41} ${h * 0.88} Q${-w * 0.48} ${h * 0.86} ${-w * 0.48} ${h * 0.83}Z`} />
                    {Icon && <Icon x={-r * 0.47} y={h * 0.735} size={r * 0.94} opacity={0.24} color={ink} strokeWidth={1.2} />}
                  </g>
                ) : (
                  <>
                    <path d={`M${i ? -w / 2 : 0} ${rail} H${i < items.length - 1 ? w / 2 : 0} M0 ${rail} V${h * 0.67}`}
                      stroke={accent} strokeWidth={3 * size} strokeDasharray={`0.1 ${8 * size}`} strokeLinecap="round" />
                    <circle cy={rail} r={10 * size} fill="white" stroke={accent} strokeWidth={3 * size} />
                    <circle cy={rail} r={5 * size} fill={fill} />
                    <path d={`M${-r * 0.28} ${badgeY + r * 0.8} L0 ${rail - 17 * size} L${r * 0.28} ${badgeY + r * 0.8}Z`} fill={fill} />
                  </>
                )}
                <circle cy={badgeY} r={r} fill={fill} style={{ filter: "drop-shadow(0 4px 4px #1e293b35)" }} />
                <circle cy={badgeY} r={r * 0.72} fill="white" style={{ filter: "drop-shadow(0 3px 4px #1e293b44)" }} />
                {Icon && <Icon x={-iconWidth / 2} y={badgeY - iconWidth / 2} size={iconWidth} color={themed ? heading : "#394659"} strokeWidth={1.5} />}
                {label("title", h * (pins ? 0.748 : 0.49), pins ? 16 : 22, w * 0.9, h * 0.13, pins ? (themed ? heading : "#233045") : ink)}
                {label("subtitle", h * (pins ? 0.9 : 0.633), 13, w * 0.85, h * 0.196, pins ? (themed ? detail : "#526074") : ink)}
              </>
            ) : (
              <>
                <g transform={`translate(0 ${top})`}>
                  <path d={path} fill={fill} />
                  {ribbon && <path d={`M${low} 0H${high}L${high + head} ${band / 2}H${low + notch}Z`} fill={ink === "#ffffff" ? "black" : "white"} opacity={0.15} />}
                  {callouts ? <circle cy={band / 2} r={band * 0.21} fill="white" /> : (
                    <>
                      <text x={0} y={band * (detailed ? 0.184 : 0.278)} dominantBaseline="central" textAnchor="middle"
                        fontSize={Math.min(44 * size, band * (detailed ? 0.25 : 0.35))} fill={ink} fontWeight={500}>
                        {number}
                      </text>
                      {label("title", band * (detailed ? 0.412 : 0.736), detailed ? 15 : 17, w * 0.67, band * 0.23)}
                      {label("subtitle", band * 0.729, 11.5, w * 0.68, band * 0.423)}
                    </>
                  )}
                </g>
                {callouts && (
                  <>
                    <line y1={stem} y2={top - 8 * size} stroke={accent} strokeWidth={3 * size} />
                    <circle cy={stem} r={8 * size} fill={fill} />
                    {label("title", detailed ? h * 0.085 : stem - h * 0.174, 19, w * 0.92, h * 0.19, themed ? heading : "#26354b")}
                    {label("subtitle", h * 0.253, 12, w * 0.9, h * 0.203, themed ? detail : "#475569")}
                  </>
                )}
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}

interface ProcessStepProps {
  variant: "folded" | "staggered" | "circles";
  w: number;
  h: number;
  tip: number;
  index: number;
  number: string;
  Icon: ReturnType<typeof resolveTimelineIcon>;
  fill: string;
  accent: string;
  ink: string;
  heading: string;
  detail: string;
  surface: string;
  detailed: boolean;
  label: (field: Field, y: number, font: number, width: number, height: number, color: string) => React.ReactNode;
}

function ProcessStep({ variant, w, h, tip, index, number, Icon, fill, accent, ink,
  heading, detail, surface, label, detailed }: ProcessStepProps) {
  const shadow = "drop-shadow(0 5px 6px #18263f30)";
  if (variant === "circles") {
    const r = Math.min(w * 0.415, h * 0.426);
    const y = h * 0.46;
    const arc = r * 1.025;
    // Express captions in disc units so wide and narrow collections use the same proportions.
    const scale = r / Math.min(w / 160, h / 105);
    const textY = Icon ? y : y - r * 0.18;
    return (
      <>
        <path d={`M${-arc * 0.94} ${y + arc * 0.34} A${arc} ${arc} 0 1 1 ${arc * 0.94} ${y + arc * 0.34}`}
          fill="none" stroke={fill} strokeWidth={r * 0.079} strokeLinecap="round" />
        <circle cy={y} r={r * 0.93} fill={surface} stroke="white" strokeWidth={r * 0.036} style={{ filter: shadow }} />
        {Icon && <Icon x={-r * 0.184} y={y - r * 0.64} size={r * 0.368} strokeWidth={2} color={accent} />}
        {label("title", textY + r * (detailed ? -0.075 : 0.13), scale * 0.164, r * 1.56, r * 0.3, heading)}
        {label("subtitle", textY + r * 0.28, scale * 0.121, r * 1.39, r * 0.46, detail)}
        <circle cy={y + r} r={r * 0.248} fill={fill} style={{ filter: shadow }} />
        <text y={y + r} textAnchor="middle" dominantBaseline="central" fontSize={r * 0.188} fontWeight={650} fill={ink}>
          {number}
        </text>
      </>
    );
  }
  const left = -(w + tip) / 2;
  const right = left + w;
  const iconSize = Math.min(w * 0.255, h * 0.16);
  // All arrow tips meet on one axis, including when alternate bodies are offset.
  const chevron = (top: number, height: number) => {
    const bottom = top + height;
    const x1 = left + tip * (2 * top / h);
    const x2 = left + tip * (2 - 2 * bottom / h);
    return `M${x1} ${top}h${w} L${right + tip} ${h / 2} L${x2 + w} ${bottom}h${-w} L${left + tip} ${h / 2}Z`;
  };
  if (variant === "folded") {
    const middle = h / 2;
    const strip = h * 0.09;
    const point = right + tip;
    return (
      <>
        <path d={chevron(0, h)} fill="white" style={{ filter: "drop-shadow(5px 2px 5px #33476635)" }} />
        <path fill={fill} d={`M${left + tip * 0.4} ${h * 0.2} h${w * 0.045}
          L${left + tip + w * 0.04} ${middle - strip} H${point - w * 0.21}
          l${-w * 0.035} ${strip} l${w * 0.035} ${strip} H${left + tip + w * 0.04}
          L${left + tip * 0.4 + w * 0.045} ${h * 0.8} h${-w * 0.045} L${left + tip} ${middle}Z`} />
        {Icon && <Icon x={-iconSize / 2} y={h * 0.24 - iconSize / 2} size={iconSize} strokeWidth={1.4} color={accent} />}
        <g transform={`translate(${-w * 0.025} 0)`}>
          {label("title", middle, 13.5, w * 0.55, strip * 1.9, ink)}
        </g>
        <text x={point - w * 0.123} y={middle} textAnchor="middle" dominantBaseline="central"
          fontWeight={800} fontSize={w * 0.115} fill={heading}>{number}</text>
        {label("subtitle", h * 0.745, 11.5, w * 0.64, h * 0.265, detail)}
      </>
    );
  }
  const raised = index % 2 === 1;
  const top = raised ? 0 : h * 0.185;
  const body = h * 0.815;
  const mid = h / 2;
  return (
    <>
      <path d={chevron(top, body)} fill={fill} style={{ filter: "drop-shadow(-4px 3px 4px #18263f35)" }} />
      {Icon && <Icon x={-iconSize / 2} y={h * (raised ? 0.91 : 0.09) - iconSize / 2} size={iconSize} color={accent} strokeWidth={1.55} />}
      <circle cx={w * 0.51} cy={mid} r={w * 0.045} fill="#00000026" />
      <circle cx={w * 0.51} cy={mid} r={w * 0.023} fill="white" />
      <text y={mid} fontSize={Math.min(w * 0.275, h * 0.164)} textAnchor="middle" dominantBaseline="central"
        fill={ink} fontWeight={400}>{number}</text>
      {label("title", mid + body * (raised ? 0.205 : -0.205), 15, w * 0.71, body * 0.165, ink)}
      {label("subtitle", top + body * (raised ? 0.212 : 0.788), 12, w * 0.675, body * 0.32, ink)}
    </>
  );
}
