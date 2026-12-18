"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const OVERSCAN_ROWS = 2;

interface VirtualizedResourceGridProps {
  resources: unknown[];
  viewMode: "normal" | "compact";
  scrollRootRef: React.RefObject<HTMLElement | null>;
  /** Bump when accordion expand/collapse shifts grid position in the scroll area. */
  layoutEpoch?: number;
  className?: string;
  renderItem: (resource: unknown, index: number) => React.ReactNode;
}

/**
 * Keep the full grid footprint in the document, but only mount nearby rows.
 * The measured element is inside the indent and padding. Using the outer width
 * here can put a different number of items in a virtual row than in a CSS row.
 */
export function VirtualizedResourceGrid({
  resources,
  viewMode,
  scrollRootRef,
  layoutEpoch = 0,
  className,
  renderItem,
}: VirtualizedResourceGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ cols: 1, rowHeight: 66, gap: 8 });
  const [range, setRange] = useState({ start: 0, end: 0 });
  const compact = viewMode === "compact";
  const { cols, rowHeight, gap } = layout;
  const stride = rowHeight + gap;
  const rows = Math.ceil(resources.length / cols);
  const height = Math.max(0, rows * stride - gap);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const measure = () => {
      const width = grid.getBoundingClientRect().width;
      if (!width) return;
      const gap = parseFloat(getComputedStyle(grid).columnGap);
      const minWidth = compact ? 56 : 72;
      const cols = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
      // Compact cards are square. Normal cards have h-16 content and two 1px borders.
      const rowHeight = compact
        ? (width + gap) / cols - gap
        : 4 * parseFloat(getComputedStyle(document.documentElement).fontSize) + 2;
      setLayout((prev) => prev.cols === cols && prev.rowHeight === rowHeight && prev.gap === gap
        ? prev : { cols, rowHeight, gap });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [compact]);

  useLayoutEffect(() => {
    const root = scrollRootRef.current;
    const grid = gridRef.current;
    if (!root || !grid) return;
    const updateRange = () => {
      const viewport = root.getBoundingClientRect();
      const top = viewport.top - grid.getBoundingClientRect().top;
      const bottom = top + viewport.height;
      const nearby = bottom > -OVERSCAN_ROWS * stride && top < height + OVERSCAN_ROWS * stride;
      const start = nearby ? Math.max(0, Math.floor(top / stride) - OVERSCAN_ROWS) : 0;
      const end = nearby ? Math.min(rows, Math.ceil(bottom / stride) + OVERSCAN_ROWS) : 0;
      setRange((prev) => prev.start === start && prev.end === end ? prev : { start, end });
    };
    updateRange();
    root.addEventListener("scroll", updateRange, { passive: true });
    const observer = new ResizeObserver(updateRange);
    observer.observe(root);
    // Earlier categories may change height without resizing this grid.
    if (root.firstElementChild) observer.observe(root.firstElementChild);
    return () => {
      root.removeEventListener("scroll", updateRange);
      observer.disconnect();
    };
  }, [scrollRootRef, layoutEpoch, height, rows, stride]);

  const start = range.start * cols;
  return (
    <div className={cn("ml-4", compact ? "p-1" : "p-2")}>
      <div
        ref={gridRef}
        className={cn(
          "grid content-start",
          compact ? "gap-1 max-[769px]:gap-3" : "gap-2 max-[769px]:gap-4",
          className,
        )}
        style={{
          height,
          paddingTop: Math.min(height, range.start * stride),
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridAutoRows: rowHeight,
        }}
      >
        {resources.slice(start, range.end * cols).map((resource, i) => renderItem(resource, start + i))}
      </div>
    </div>
  );
}
