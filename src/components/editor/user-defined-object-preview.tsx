"use client";

import { memo } from "react";

/** Imported and previously saved SVGs must stay in an image context, outside the editor DOM. */
export const UserDefinedObjectPreview = memo(function UserDefinedObjectPreview({
  svg,
  size,
}: {
  svg: string;
  size: number;
}) {
  if (!svg || typeof svg !== "string") return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- inline SVG data needs no image optimizer
    <img
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.toWellFormed())}`}
      alt=""
      draggable={false}
      width={size}
      height={size}
      className="shrink-0"
    />
  );
});
