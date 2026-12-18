"use client";

import { ROADMAP_PATHS, type RoadmapPath } from "@/lib/roadmap-paths";
import { cn } from "@/lib/utils";

export function RoadmapPathPicker({ chosen, onChoose, compact }: {
  chosen?: RoadmapPath;
  onChoose: (path: RoadmapPath) => void;
  compact?: boolean;
}) {
  return (
    <fieldset className={cn(compact && "px-3 py-1")}>
      <legend className="text-xs font-semibold">Roadmap path</legend>
      <div className={cn("grid gap-1", compact ? "grid-cols-6" : "mt-2 grid-cols-3")}>
        {ROADMAP_PATHS.map(({ id, label, d }) => (
          <button key={id} type="button" aria-label={label} title={label}
            aria-pressed={chosen === id} onClick={() => onChoose(id)}
            className={cn("flex flex-col items-center rounded-md border py-1 text-xs hover:bg-accent",
              chosen === id && "border-primary bg-accent")}>
            <svg viewBox="0 0 40 32" width={compact ? 24 : 36} height={compact ? 20 : 28} aria-hidden>
              <path d={d} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />
            </svg>
            {!compact && label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
