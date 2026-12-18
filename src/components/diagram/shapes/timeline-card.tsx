"use client";

import React from "react";
import type { DiagramNodeData, TimelineEntryData } from "@/lib/types";
import { resolveGlobalVariablesInRuns } from "@/lib/global-properties";
import { processLabelColor } from "@/lib/process-chart-colors";
import { labelToRuns } from "@/lib/rich-text";
import { useGlobalProperties, useGlobalVariableContext } from "../global-properties-context";
import { TextboxRichDisplay } from "../textbox-rich-display";
import { MindmapNodeShape } from "./mindmap-node";

export function TimelineCard({ node, entry, label, onEditLabel, onEditMarker, ...props }: {
  node: DiagramNodeData;
  entry: TimelineEntryData;
  label: string;
  onEditLabel?: (event: React.MouseEvent) => void;
  onEditMarker?: (id: string) => void;
  allMindmapNodes?: DiagramNodeData[];
  slideColorTransition?: string;
  onVerticalAlignChange?: (position: "top" | "middle" | "bottom") => void;
}) {
  const globals = useGlobalProperties();
  const context = useGlobalVariableContext();
  const milestone = node.timelineVariant === "milestone";
  const accent = node.borderColor ?? "#397ed7";
  const year = entry.year ?? "";
  const fontSize = node.fontSize ?? 13;
  const editLabel = onEditLabel ?? (() => {});
  return (
    <>
      <MindmapNodeShape
        {...props} node={node} tag="" isEditingTag={false} editTagText=""
        onTagTextChange={() => {}} onTagSubmit={() => {}} onTagKeyDown={() => {}} onTagDoubleClick={() => {}}
        label={node.timelineVariant ? "" : label} isEditingLabel={false} editRuns={[]}
        onRichLabelSubmit={() => {}} onLabelKeyDown={() => {}} onLabelDoubleClick={editLabel}
      />
      {node.timelineVariant && (
        <div
          className="absolute inset-0 flex items-center overflow-hidden"
          style={{
            alignItems: node.textVerticalPosition === "top" ? "flex-start"
              : node.textVerticalPosition === "bottom" ? "flex-end" : "center",
            padding: milestone ? "6px 14px" : "0 3px", gap: 14,
            color: node.timelineCardFillMode === "theme-hues" ? processLabelColor(accent) : accent,
            fontFamily: node.fontFamily,
            textAlign: node.textJustify === "full" ? "justify" : node.textJustify,
            transition: props.slideColorTransition,
          }}
          onDoubleClick={onEditMarker ? (e) => { e.stopPropagation(); onEditMarker(entry.id); } : undefined}
        >
          {milestone && year && (
            <div className="shrink-0 whitespace-pre-line text-center font-bold leading-none tabular-nums"
              style={{ fontSize: /^\d{4}$/.test(year) ? fontSize * 2.45 : fontSize * 1.25, maxWidth: "32%", overflowWrap: "anywhere" }}>
              {/^\d{4}$/.test(year) ? year.slice(0, 2) + "\n" + year.slice(2) : year}
            </div>
          )}
          <div className="min-w-0 flex-1">
            {entry.title && (
              <div className="mb-1 break-words font-bold leading-tight" style={{ fontSize: fontSize * 1.22 }}>
                {entry.title}
              </div>
            )}
            <TextboxRichDisplay node={node} onDoubleClick={editLabel} pointerEventsNone={!onEditLabel}
              runs={resolveGlobalVariablesInRuns(node.richLabel ?? labelToRuns(label), globals, context)} />
          </div>
        </div>
      )}
    </>
  );
}
