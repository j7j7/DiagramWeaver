"use client";

import PptxGenJS from "@/vendor/powerpoint/pptxgenjs";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { DiagramEditorExportOptions } from "@/components/editor/diagram-editor-inner-props";
import type { Transform } from "@/hooks/use-canvas-transform";
import { parseColorToRgbChannels } from "@/lib/color-shift";
import { waitTwoAnimationFrames } from "@/lib/diagram-editor/editor-support";
import { toPngWithDiagramExportFixes } from "@/lib/html-to-image-fit-png";
import { CaptureViewer } from "@/lib/presentation-thumbnail-capture-runtime";
import { computeUnionExportContentBounds } from "@/lib/presentation-viewport-fit";
import type { DiagramData, DiagramNodeData } from "@/lib/types";

// PowerPoint wide slides are 13 1/3 by 7 1/2 inches, or 1280 by 720 CSS pixels.
const WIDTH = 1280;
const HEIGHT = 720;
const DPI = 96;
const FULL_SLIDE = { x: 0, y: 0, w: WIDTH / DPI, h: HEIGHT / DPI };
const IDENTITY = { x: 0, y: 0, k: 1 };

function frameForSlides(diagrams: DiagramData[]): Transform {
  const bounds = computeUnionExportContentBounds(diagrams);
  if (!bounds) return IDENTITY;
  const { minX, minY, maxX, maxY } = bounds;
  // No interactive minimum zoom. Wide diagrams must fit even below 10%.
  const k = Math.min(WIDTH / (maxX - minX), HEIGHT / (maxY - minY), 2.5);
  return { x: (WIDTH - k * (minX + maxX)) / 2, y: (HEIGHT - k * (minY + maxY)) / 2, k };
}

function colorHex(css: string) {
  const rgb = parseColorToRgbChannels(css);
  if (!rgb || rgb.a === 0) return undefined;
  return [rgb.r, rgb.g, rgb.b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function position(box: DOMRect, origin: DOMRect, frame: Transform) {
  return {
    x: (frame.x + (box.x - origin.x) * frame.k) / DPI,
    y: (frame.y + (box.y - origin.y) * frame.k) / DPI,
    w: box.width * frame.k / DPI,
    h: box.height * frame.k / DPI,
  };
}

const SHAPES = new Map<string, PptxGenJS.SHAPE_NAME>([
  ["generic.object.rectangle", "rect"],
  ["generic.object.rounded-rectangle", "roundRect"],
  ["generic.object.circle", "ellipse"],
  ["generic.object.ellipse", "ellipse"],
  ["generic.text.text", "rect"],
  ["generic.text.textbox", "roundRect"],
]);

function addNativeItem(
  slide: PptxGenJS.Slide, node: DiagramNodeData, el: HTMLElement, origin: DOMRect, frame: Transform,
) {
  const shape = SHAPES.get(node.type);
  if (!shape || node.rotation || node.tag || node.shadow || node.richLabel?.length || node.textOutlineWidth ||
      node.textGlowBlur || node.textDropShadowEnabled || node.highlightAnim || node.borderStyle === "gradient" ||
      (node.backgroundStyle && !["none", "solid"].includes(node.backgroundStyle)) ||
      (node.textPosition && node.textPosition !== "center")) return false;

  const plain = node.type === "generic.text.text";
  const textbox = node.type === "generic.text.textbox";
  const paint = el.querySelector("svg > rect, svg > circle, svg > ellipse");
  if (!plain && !textbox && !paint) return false;
  const svg = paint && getComputedStyle(paint);
  // The viewer may supply a gradient even when no explicit styles were saved.
  if (svg?.fill.startsWith("url(") || svg?.stroke.startsWith("url(")) return false;
  const fill = plain || node.backgroundStyle === "none" ? undefined
    : colorHex(svg?.fill ?? node.backgroundColor ?? "#ffffff");
  const stroke = plain || node.borderStyle === "none" ? undefined
    : colorHex(svg?.stroke ?? node.borderColor ?? "#d1d5db");
  const box = el.querySelector<HTMLElement>("[data-dw-text-frame]") ?? el;
  const label = box.innerText.trim();
  const text = getComputedStyle(el.querySelector("span") ?? el);
  const points = frame.k * 72 / DPI;
  const options: PptxGenJS.TextPropsOptions = {
    ...position(box.getBoundingClientRect(), origin, frame),
    isTextBox: plain,
    objectName: label || node.type,
    shape,
    fill: fill ? { color: fill } : { type: "none" },
    line: stroke ? {
      color: stroke,
      width: (node.borderWidth ?? 2) * points,
      dashType: node.borderStyle === "dotted" ? "sysDot" : "solid",
    } : { type: "none" },
    margin: 0,
    align: node.textJustify === "full" ? "justify" : node.textJustify ?? "center",
    valign: node.textVerticalPosition ?? "middle",
    fontFace: node.fontFamily?.split(",")[0].replace(/['"]/g, "") || "Arial",
    fontSize: Math.max(1, parseFloat(text.fontSize) * points),
    bold: Number(text.fontWeight) >= 600,
    italic: text.fontStyle === "italic",
    underline: node.textDecoration === "underline" ? { style: "sng" } : undefined,
    color: colorHex(text.color),
    fit: "shrink",
  };
  slide.addText(label, options);
  return true;
}

// Render just this item, including labels that protrude past the resource icon.
// Keep the original viewer intact so even auto-sized or rotated items stay put.
async function addItemPicture(
  slide: PptxGenJS.Slide, el: HTMLElement, node: DiagramNodeData | undefined,
  context: { origin: DOMRect; frame: Transform; ratio: number; canvas: HTMLElement; items: HTMLElement[] },
) {
  const { origin, frame, ratio, canvas, items } = context;
  const rect = el.getBoundingClientRect();
  const boxes = [rect, ...Array.from(el.querySelectorAll("p, span, img, svg, canvas, [data-dw-text-frame]"), (child) => child.getBoundingClientRect())]
    .filter((box) => box.width && box.height);
  if (!boxes.length) return;
  // CSS drop shadows extend outside the DOM rect, especially below the shape.
  const pad = node?.shadow ? 80 : 12;
  const x = Math.max(origin.x - frame.x / frame.k, Math.min(...boxes.map((b) => b.left)) - pad);
  const y = Math.max(origin.y - frame.y / frame.k, Math.min(...boxes.map((b) => b.top)) - pad);
  const right = Math.min(origin.x + (WIDTH - frame.x) / frame.k, Math.max(...boxes.map((b) => b.right)) + pad);
  const bottom = Math.min(origin.y + (HEIGHT - frame.y) / frame.k, Math.max(...boxes.map((b) => b.bottom)) + pad);
  const width = Math.ceil(right - x);
  const height = Math.ceil(bottom - y);
  if (width <= 0 || height <= 0) return;
  const crop = document.createElement("div");
  crop.style.cssText = `position:relative;overflow:hidden;width:${width}px;height:${height}px`;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.style.left = `${origin.x + el.offsetLeft - x}px`;
  copy.style.top = `${origin.y + el.offsetTop - y}px`;
  copy.style.width = getComputedStyle(el).width;
  crop.append(copy);
  el.closest("[data-pptx-host]")!.append(crop);
  try {
    const pixelRatio = Math.min(ratio * frame.k, 8192 / width, 8192 / height);
    let frostedBackdrop;
    const glass = el.querySelector<HTMLElement>("[data-frosted-glass-stack]");
    if (glass) {
      // A glass picture needs the pixels below it at the original position.
      // Exclude the glass itself and every foreground item from the blur.
      const foreground = items.slice(items.indexOf(el));
      for (const item of foreground) item.style.display = "none";
      try {
        const inset = Math.ceil(3 * (Number(glass.dataset.frostedExportBlur) || 0));
        const image = new Image();
        image.src = await toPngWithDiagramExportFixes(
          canvas,
          { width: width + 2 * inset, height: height + 2 * inset, pixelRatio },
          { x: origin.x - x + inset, y: origin.y - y + inset, k: 1 },
        );
        await image.decode();
        frostedBackdrop = { image, inset };
      } finally {
        for (const item of foreground) item.style.removeProperty("display");
      }
    }
    const data = await toPngWithDiagramExportFixes(crop, { width, height, pixelRatio, frostedBackdrop });
    const label = el.innerText.trim() || "Diagram item";
    slide.addImage({ data, ...position(new DOMRect(x, y, width, height), origin, frame), objectName: label, altText: label });
  } finally {
    crop.remove();
  }
}

async function addEditableItems(
  slide: PptxGenJS.Slide, canvas: HTMLElement, diagram: DiagramData, frame: Transform, ratio: number,
) {
  const layer = canvas.querySelector<HTMLElement>("[data-diagram-layer]")!;
  const origin = layer.getBoundingClientRect();
  const items = Array.from(layer.querySelectorAll<HTMLElement>(":scope > [data-node-id]"))
    .sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex));
  if (diagram.connections.length) {
    // Keep curved lines, arrowheads, labels and gradients together on a transparent back layer.
    const background = canvas.style.background;
    canvas.style.background = "transparent";
    for (const el of items) el.style.visibility = "hidden";
    const data = await toPngWithDiagramExportFixes(canvas, { width: WIDTH, height: HEIGHT, pixelRatio: ratio }, frame);
    slide.addImage({ data, ...FULL_SLIDE, objectName: "Connections", altText: "Connections" });
    for (const el of items) el.style.removeProperty("visibility");
    canvas.style.background = background;
  }
  const nodes = new Map(diagram.nodes.map((node) => [node.id, node]));
  for (const el of items) {
    const node = nodes.get(el.dataset.nodeId!);
    if (!node || !addNativeItem(slide, node, el, origin, frame)) {
      await addItemPicture(slide, el, node, { origin, frame, ratio, canvas, items });
    }
  }
}

export async function exportPowerPoint(
  slides: { diagram: DiagramData; index: number }[],
  slideCount: number,
  title: string,
  options: DiagramEditorExportOptions,
): Promise<Blob> {
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = title;
  deck.author = "Diagram Weaver";
  const ratio = options.quality === "low" ? 1 : options.quality === "high" ? 4 : 2;
  const frame = frameForSlides(slides.map(({ diagram }) => diagram));
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  const host = document.createElement("div");
  host.dataset.pptxHost = "";
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-24000px;top:0;pointer-events:none;opacity:0;width:${WIDTH}px;height:${HEIGHT}px`;
  document.body.append(host);
  const root = createRoot(host);
  try {
    for (const [i, { diagram, index }] of slides.entries()) {
      options.onSlideProgress?.(i + 1, slides.length);
      flushSync(() => root.render(
        <CaptureViewer
          key={index}
          diagram={diagram}
          theme={theme}
          transform={IDENTITY}
          globalVariableContext={{ slideIndex: index, slideCount }}
          connectionsBehindNodesEnabled={options.pptxMode === "items" ? true : undefined}
        />,
      ));
      // ViewerCanvas replaces its loading placeholder in a client effect.
      const deadline = performance.now() + 8000;
      let canvas: HTMLElement | null;
      do {
        await waitTwoAnimationFrames();
        canvas = host.querySelector<HTMLElement>("#canvas-container");
      } while (!canvas && performance.now() < deadline);
      if (!canvas) throw new Error("PowerPoint slide did not mount");
      await Promise.all(Array.from(canvas.querySelectorAll("img"), (img) => {
        img.loading = "eager";
        return img.decode();
      }));
      await document.fonts.ready;
      await waitTwoAnimationFrames();
      const slide = deck.addSlide();
      slide.background = { color: colorHex(getComputedStyle(canvas).backgroundColor) ?? "FFFFFF" };
      if (options.pptxMode === "items") {
        await addEditableItems(slide, canvas, diagram, frame, ratio);
      } else {
        const data = await toPngWithDiagramExportFixes(canvas, { width: WIDTH, height: HEIGHT, pixelRatio: ratio }, frame);
        slide.addImage({ data, ...FULL_SLIDE, objectName: title, altText: title });
      }
    }
  } finally {
    root.unmount();
    host.remove();
  }
  return await deck.write({ outputType: "blob", compression: true }) as Blob;
}
