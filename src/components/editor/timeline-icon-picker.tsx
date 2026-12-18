"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { timelineIcons, resolveTimelineIcon, timelineIconLabel } from "@/lib/timeline-icons";

// Reserve the first cell of each 6 × 3 page for clearing the icon.
const PAGE_SIZE = 17;
const icons = Object.entries(timelineIcons);
const pageCount = Math.ceil(icons.length / PAGE_SIZE);

interface TimelineIconPickerProps {
  value?: string;
  onChange: (icon: string) => void;
  label?: string;
}

export function TimelineIconPicker({ value, onChange, label = "Icon" }: TimelineIconPickerProps) {
  const current = resolveTimelineIcon(value);
  const [page, setPage] = useState(() => {
    const index = icons.findIndex(([, Icon]) => Icon === current);
    return Math.floor(Math.max(0, index) / PAGE_SIZE);
  });
  const start = page * PAGE_SIZE;

  return (
    <div role="group" aria-label={label} className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">Icons</span>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="icon" className="h-7 w-7"
            aria-label="Previous icon page" title="Previous icon page" disabled={page === 0}
            onClick={() => setPage(page - 1)}>
            <ChevronLeft />
          </Button>
          <span aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
            {page + 1} of {pageCount}
          </span>
          <Button type="button" variant="outline" size="icon" className="h-7 w-7"
            aria-label="Next icon page" title="Next icon page" disabled={page === pageCount - 1}
            onClick={() => setPage(page + 1)}>
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-6 grid-rows-3 gap-1">
        <Button type="button" size="sm" className="h-8 px-0 text-xs"
          variant={current ? "outline" : "default"} aria-pressed={!current} onClick={() => onChange("none")}>
          None
        </Button>
        {icons.slice(start, start + PAGE_SIZE).map(([name, Icon]) => (
          <Button type="button" key={name} size="sm" className="h-8 px-0"
            variant={current === Icon ? "default" : "outline"}
            aria-label={timelineIconLabel(name)} title={timelineIconLabel(name)} aria-pressed={current === Icon} onClick={() => onChange(name)}>
            <Icon aria-hidden />
          </Button>
        ))}
      </div>
    </div>
  );
}
