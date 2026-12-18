"use client";

import type { SVGProps } from "react";
import { CLOUD_SHAPE_PATH_D, CLOUD_SHAPE_VIEW_BOX } from "@/lib/cloud-shape";

// Share the same silhouettes across the resource list, compact grid and search.
const shapes = {
  line: <path d="M2 12H22" stroke="#14b8a6" strokeWidth="2.5" strokeLinecap="round" />,
  square: <rect x="3" y="3" width="18" height="18" fill="#38cbb0" />,
  circle: <circle cx="12" cy="12" r="9" fill="#548df5" />,
  ring: <circle cx="12" cy="12" r="7" stroke="#f5a311" strokeWidth="4.5" />,
  point: <circle cx="12" cy="12" r="5" fill="#ff5367" />,
  rectangle: <rect x="2" y="5" width="20" height="14" fill="#519bfa" />,
  "rounded-rectangle": <rect x="2" y="5" width="20" height="14" rx="4" fill="#a786ee" />,
  triangle: <path d="M12 2 22 21H2Z" fill="#ff6b6b" />,
  star: <path d="m12 2 3 7 7 .5-5.5 5 1.8 7L12 18l-6.3 3.5 1.8-7-5.5-5L9 9Z" fill="#ffbf21" />,
  cloud: <path d={CLOUD_SHAPE_PATH_D} fill="#55bcf6" />,
  parallelogram: <path d="M2 5H18L22 19H6Z" fill="#ff6b6b" />,
  trapezoid: <path d="M2 4H22L17 20H7Z" fill="#2fc3b8" />,
  kite: <path d="M12 1 19 12 12 23 5 12Z" fill="#79ce5a" />,
  hexagon: <path d="M12 2 21 8V16L12 22 3 16V8Z" fill="#ffca37" />,
  pentagon: <path d="M12 2 22 10 18 21H6L2 10Z" fill="#38b9d4" />,
  octagon: <path d="M8 3H16L22 9V15L16 21H8L2 15V9Z" fill="#c882de" />,
  jigsaw: <path d="M3 3H9a3 3 0 0 0 6 0H21V9a3 3 0 0 0 0 6V21H15a3 3 0 0 0-6 0H3V15a3 3 0 0 0 0-6Z" fill="#ff9738" />,
  arrowhead: <path d="M21 3V21L2 12Z" fill="#ff6397" />,
  chevron: <path d="M2 3H15L22 12 15 21H2L9 12Z" fill="#ffca37" />,
  "uml-class": (
    <g stroke="#4572b8" strokeWidth="1.3">
      <rect x="3" y="3" width="18" height="18" rx="1" fill="#e0efff" />
      <path d="M3 9V4Q3 3 4 3H20Q21 3 21 4V9Z" fill="#5898f5" />
      <path d="M3 15H21" />
    </g>
  ),
};

export function hasObjectPaletteIcon(slug: string): slug is keyof typeof shapes {
  return Object.hasOwn(shapes, slug);
}

export function ObjectPaletteIcon({ slug, ...props }: SVGProps<SVGSVGElement> & { slug: keyof typeof shapes }) {
  return (
    <svg {...props} viewBox={slug === "cloud" ? CLOUD_SHAPE_VIEW_BOX : "0 0 24 24"} fill="none" aria-hidden>
      {shapes[slug]}
    </svg>
  );
}
