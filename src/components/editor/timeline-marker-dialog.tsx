"use client";

import React, { useState } from "react";
import type { DiagramNodeData, TimelineEntryData } from "@/lib/types";
import { shiftHueOfColor } from "@/lib/color-shift";
import { TimelineIconPicker } from "./timeline-icon-picker";
import { RoadmapPathPicker } from "./roadmap-path-picker";
import type { RoadmapPath } from "@/lib/roadmap-paths";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function TimelineMarkerDialog({ entry, variant, hueDelta, onClose, onSave }: {
  hueDelta: number;
  entry: TimelineEntryData;
  variant: NonNullable<DiagramNodeData["timelineVariant"]>;
  onClose: () => void;
  onSave: (patch: Partial<TimelineEntryData>, path?: RoadmapPath) => void;
}) {
  const accent = shiftHueOfColor(entry.borderColor ?? "#397ed7", hueDelta);
  const [path, setPath] = useState<RoadmapPath>();
  const [icon, setIcon] = useState(entry.icon ?? "Flag");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto" onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Edit milestone</DialogTitle>
          <DialogDescription>Click the description on the canvas to edit its text.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4 text-sm" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const color = String(data.get("color"));
          onSave({
            title: String(data.get("title")).trim(),
            ...(variant !== "progression" && { year: String(data.get("year")).trim() }),
            ...(variant === "milestone" ? { progress: Number(data.get("progress")) } : { icon }),
            // Store the unshifted base so the timeline only rotates this accent once.
            ...(color !== accent.toLowerCase() && { borderColor: shiftHueOfColor(color, -hueDelta) }),
          }, path);
        }}>
          <label className="grid gap-1">Title<Input name="title" defaultValue={entry.title} /></label>
          <div className="flex gap-3">
            {variant !== "progression" && (
              <label className="grid flex-1 gap-1">Year<Input name="year" defaultValue={entry.year} /></label>
            )}
            {variant === "milestone" && (
              <label className="grid flex-1 gap-1">Progress (%)
                <Input name="progress" type="number" min={0} max={100} defaultValue={entry.progress ?? 0} required />
              </label>
            )}
            <label className="grid gap-1">Accent
              <Input name="color" type="color" className="w-16 p-1" defaultValue={accent} />
            </label>
          </div>
          {variant !== "milestone" && (
            <TimelineIconPicker value={icon} onChange={setIcon} />
          )}
          {variant === "roadmap" && (
            <div>
              <RoadmapPathPicker chosen={path} onChoose={setPath} />
              <p className="mt-1 text-xs text-muted-foreground">Choosing a path redistributes all milestones.</p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
