"use client";

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { chartSlideLerpCompatible, lerpNodeChartForSlide } from "@/lib/chart-slide-lerp";
import { clampConnectionAnimation } from "@/lib/connection-animation";
import { waitTwoAnimationFrames } from "@/lib/diagram-editor/editor-support";
import { buildExportFontEmbedCss, toCanvasWithDiagramExportFixes } from "@/lib/html-to-image-fit-png";
import { CaptureViewer } from "@/lib/presentation-thumbnail-capture-runtime";
import { computeUnionContentBounds, computeUnionExportContentBounds } from "@/lib/presentation-viewport-fit";
import { enrichDiagramResourceMetadata } from "@/lib/resource-catalog";
import type { DiagramData, SlideAnimationState } from "@/lib/types";
import { yieldToMainThread } from "@/lib/yield-to-main-thread";

export interface EmailSlide {
  diagram: DiagramData;
  index: number;
  animation?: SlideAnimationState;
}

export interface OutlookOptions {
  width: number;
  scale: number;
  padding: number;
  background: "white" | "dark" | "current" | "transparent";
  format: "png" | "gif";
  seconds: number;
  fps: number;
  loop: boolean;
}

export function hasMovingFlow({ diagram, animation }: EmailSlide) {
  return (
    animation?.enabled !== false &&
    diagram.connections.some((edge) => {
      const { enabled, speed, size, autoCount, shapeCount } = clampConnectionAnimation(edge.animation);
      return (
        enabled &&
        speed !== 0 &&
        size > 0 &&
        (autoCount || shapeCount > 0) &&
        !animation?.disabledSourceIds?.includes(edge.from) &&
        (!animation?.filterSourceIds?.length || animation.filterSourceIds.includes(edge.from))
      );
    })
  );
}

function emailFrame(slides: EmailSlide[], options: OutlookOptions) {
  const diagrams = slides.map((s) => s.diagram);
  const bounds = diagrams.some((d) => d.connections.length)
    ? computeUnionExportContentBounds(diagrams)
    : computeUnionContentBounds(diagrams);
  if (!bounds) throw new Error("Choose a diagram or selection with visible content.");
  const { width, padding, scale } = options;
  const k = (width - 2 * padding) / (bounds.maxX - bounds.minX);
  const height = Math.ceil((bounds.maxY - bounds.minY) * k + 2 * padding);
  const pixels = width * height * scale * scale;
  if (!Number.isFinite(height) || height * scale > 8192 || pixels > 12_000_000) {
    throw new Error("This image is too tall. Reduce the width or export a smaller selection.");
  }
  const frames = options.fps * options.seconds * slides.length;
  if (options.format === "gif" && (frames > 180 || pixels * frames > 80_000_000)) {
    throw new Error("Reduce the slide count, duration, frame rate or resolution to make a smaller GIF.");
  }
  return { width, height, transform: { x: padding - bounds.minX * k, y: padding - bounds.minY * k, k } };
}

async function readyCanvas(host: HTMLElement, signal: AbortSignal) {
  const deadline = performance.now() + 15000;
  do {
    await waitTwoAnimationFrames();
    signal.throwIfAborted();
    const canvas = host.querySelector<HTMLElement>("#canvas-container");
    if (!canvas || canvas.querySelector("[data-custom-image-loading]")) continue;
    if (canvas.querySelector("[data-custom-image-unavailable]")) break;
    await Promise.all(
      Array.from(canvas.querySelectorAll("img"), (image) => {
        image.loading = "eager";
        return image.decode();
      }),
    );
    await document.fonts.ready;
    return canvas;
  } while (performance.now() < deadline);
  throw new Error("Could not load all images. Check access to the image hosts and try again.");
}

export async function renderOutlook(
  slides: EmailSlide[],
  slideCount: number,
  options: OutlookOptions,
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const { width, height, transform } = emailFrame(slides, options);
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  const host = document.createElement("div");
  host.dataset.outlookCapture = "";
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-24000px;top:0;opacity:0;pointer-events:none;width:${width}px;height:${height}px`;
  document.body.append(host);
  const root = createRoot(host);
  let fonts: string | undefined;
  try {
    const requested = options.format === "png" ? slides.slice(0, 1) : slides;
    const sources = await Promise.all(
      requested.map(async (slide) => ({
        ...slide,
        diagram: await enrichDiagramResourceMetadata({ ...slide.diagram, subDiagrams: undefined }),
      })),
    );
    async function capture(slide: EmailSlide, time: number) {
      signal.throwIfAborted();
      const { diagram, index, animation } = slide;
      const background = {
        white: "#ffffff",
        dark: "#111827",
        transparent: "transparent",
        current: diagram.canvasBackgroundColor,
      }[options.background];
      flushSync(() =>
        root.render(
          <CaptureViewer
            key={index}
            diagram={{ ...diagram, canvasBackgroundColor: background }}
            theme={theme}
            transform={transform}
            globalVariableContext={{ slideIndex: index, slideCount }}
            exportAnimationTimeSeconds={time}
            animationConnectionsEnabled={animation?.enabled ?? true}
            animationFilterSourceIds={
              animation?.filterSourceIds?.length ? new Set(animation.filterSourceIds) : undefined
            }
            animationDisabledSources={new Set(animation?.disabledSourceIds)}
          />,
        ),
      );
      const canvas = await readyCanvas(host, signal);
      fonts ??= await buildExportFontEmbedCss(canvas, {});
      signal.throwIfAborted();
      return toCanvasWithDiagramExportFixes(
        canvas,
        {
          width,
          height,
          pixelRatio: options.scale,
          fontEmbedCSS: fonts,
          includeQueryParams: true,
          onImageErrorHandler: () => {
            throw new Error("An image could not be embedded. Check its sharing permissions.");
          },
        },
        transform,
      );
    }

    const first = await capture(sources[0], 0);
    const blob =
      options.format === "png"
        ? await new Promise<Blob>((resolve, reject) =>
            first.toBlob(
              (value) => (value ? resolve(value) : reject(new Error("Could not encode this PNG."))),
              "image/png",
            ),
          )
        : await emailGif(first, sources, options, capture, signal, progress);
    return { blob, width: first.width, height: first.height };
  } finally {
    root.unmount();
    host.remove();
  }
}

// Match numeric chart changes using the viewer's interpolation. Crossfade the other slide content.
function transitionSlide(from: EmailSlide, to: EmailSlide, fraction: number) {
  const previous = new Map(from.diagram.nodes.map((node) => [node.id, node]));
  let changed = false;
  const nodes = to.diagram.nodes.map((node) => {
    const old = previous.get(node.id);
    if (!old?.chart || !node.chart || !chartSlideLerpCompatible(old, node)) return node;
    changed = true;
    return { ...node, chart: lerpNodeChartForSlide(old.chart, node.chart, fraction) };
  });
  return changed ? { ...to, diagram: { ...to.diagram, nodes } } : to;
}

async function emailGif(
  first: HTMLCanvasElement,
  slides: EmailSlide[],
  options: OutlookOptions,
  capture: (slide: EmailSlide, time: number) => Promise<HTMLCanvasElement>,
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
  const { width, height } = first;
  const { fps, seconds, loop } = options;
  const count = fps * seconds;
  const surface = document.createElement("canvas");
  surface.width = width;
  surface.height = height;
  const ctx = surface.getContext("2d", { willReadFrequently: true })!;
  const encoder = GIFEncoder();
  let palette: number[][] = [];
  let previous: Uint8Array | undefined;
  // The top-left corner is normally padding and matches the theme even with a custom canvas.
  const corner = first.getContext("2d")!.getImageData(0, 0, 1, 1).data;
  const matte =
    options.background === "dark"
      ? "#111827"
      : options.background === "current"
        ? slides[0].diagram.canvasBackgroundColor || `rgb(${corner[0]},${corner[1]},${corner[2]})`
        : "#fff";
  let last = first;

  for (const [i, slide] of slides.entries()) {
    const flow = hasMovingFlow(slide);
    const reveal = !flow && slides.length === 1;
    const still = !flow && !reveal;
    const fade = i === 0 ? 0 : Math.min(Math.ceil(fps * 0.4), Math.floor(count / 2));
    const prior = last;
    let stillImage: HTMLCanvasElement | undefined = i === 0 ? first : undefined;
    for (let frame = 0; frame < count; frame++) {
      await yieldToMainThread(signal);
      progress(`Rendering frame ${i * count + frame + 1} of ${slides.length * count}…`);
      const blending = frame < fade;
      const fraction = (frame + 1) / (fade + 1);
      const source = blending ? transitionSlide(slides[i - 1], slide, fraction) : slide;
      if (source === slide && (!flow || frame === 0)) {
        stillImage ??= await capture(slide, frame / fps);
        last = stillImage;
      } else {
        last = await capture(source, frame / fps);
      }
      // GIF needs an opaque matte. The first frame is always complete for clients with motion disabled.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      if (blending) ctx.drawImage(prior, 0, 0);
      ctx.globalAlpha = blending ? fraction : 1;
      if (reveal && frame > 0) {
        const w = Math.ceil(width * Math.min(1, frame / (count * 0.75)));
        ctx.fillStyle = matte;
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(last, 0, 0, w, height, 0, 0, w, height);
      } else {
        ctx.drawImage(last, 0, 0);
      }
      ctx.globalAlpha = 1;
      const rgba = ctx.getImageData(0, 0, width, height).data;
      // Reuse one palette for motion on the same slide. Index 255 means keep the previous
      // pixel, so large stationary backgrounds compress to runs of a single byte.
      const keyFrame = frame <= fade;
      if (keyFrame) palette = quantize(rgba, 255, { format: "rgb565" });
      const indices: Uint8Array = applyPalette(rgba, palette, "rgb565");
      const delta = !keyFrame && previous;
      if (delta) {
        for (let p = 0; p < indices.length; p++) {
          const index = indices[p];
          if (index === delta[p]) indices[p] = 255;
          else delta[p] = index;
        }
      } else {
        previous = indices.slice();
      }
      const hold = (still && !blending) || (reveal && frame >= count * 0.75);
      const end = hold ? count : frame + 1;
      const delay = (Math.round((end * 100) / fps) - Math.round((frame * 100) / fps)) * 10;
      encoder.writeFrame(indices, width, height, {
        // The first slide uses the global table. Later slides have their own local palettes.
        palette: i === 0 && !keyFrame ? undefined : [...palette, ...Array(256 - palette.length).fill([0, 0, 0])],
        transparent: Boolean(delta),
        transparentIndex: 255,
        dispose: 1,
        repeat: loop ? 0 : -1,
        delay,
      });
      if (hold) break;
    }
  }
  encoder.finish();
  return new Blob([encoder.bytes()], { type: "image/gif" });
}
