"use client";

import React, { useState } from "react";
import type { DiagramNodeData, TimelineEntryData } from "@/lib/types";
import { timelineIcons } from "@/components/diagram/shapes/timeline-markers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function TimelineMarkerDialog({ entry, variant, onClose, onSave }: {
  entry: TimelineEntryData;
  variant: NonNullable<DiagramNodeData["timelineVariant"]>;
  onClose: () => void;
  onSave: (patch: Partial<TimelineEntryData>) => void;
}) {
  const [icon, setIcon] = useState(entry.icon ?? "Flag");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-sm" onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Edit milestone</DialogTitle>
          <DialogDescription>Click the description on the canvas to edit its text.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4 text-sm" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onSave({
            title: String(data.get("title")).trim(),
            ...(variant !== "progression" && { year: String(data.get("year")).trim() }),
            ...(variant === "milestone" ? { progress: Number(data.get("progress")) } : { icon }),
            borderColor: String(data.get("color")),
          });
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
              <Input name="color" type="color" className="w-16 p-1" defaultValue={entry.borderColor ?? "#397ed7"} />
            </label>
          </div>
          {variant !== "milestone" && (
            <fieldset>
              <legend className="mb-1">Icon</legend>
              <div className="grid grid-cols-6 gap-1">
                {Object.entries(timelineIcons).map(([name, Icon]) => (
                  <Button type="button" key={name} variant={icon === name ? "default" : "outline"}
                    aria-label={name} title={name} aria-pressed={icon === name} onClick={() => setIcon(name)}>
                    <Icon size={18} />
                  </Button>
                ))}
              </div>
            </fieldset>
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
