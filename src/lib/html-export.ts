"use client";

import type { DiagramEditorExportOptions } from "@/components/editor/diagram-editor-inner-props";
import type { CardElementData } from "@/lib/card-types";
import { buildExportFontEmbedCss } from "@/lib/html-to-image-fit-png";
import { sampleIconPlateColorFromUrl } from "@/lib/icon-bevel";
import { resolveResourceMetadataForType } from "@/lib/resource-catalog";
import { buildResourceIconPath, presentationIconKey, type ResourceMapping } from "@/lib/resource-mapping";
import type { DiagramData, Slide } from "@/lib/types";

export interface HtmlPresentation {
  theme: "dark" | "light";
  slides: Slide[];
  diagrams: DiagramData[];
  numbering: { indices: number[]; count: number };
  icons: [string, string][];
}

type Icon = { type: string } & Partial<ResourceMapping>;

async function collectIcons(diagrams: DiagramData[], installation: URL) {
  const refs = new Map<string, Icon>();
  function add(icon: Icon) {
    refs.set(presentationIconKey(icon), icon);
  }
  function visitCard(element: CardElementData) {
    if (element.iconRef) add(element.iconRef);
    element.children?.forEach(visitCard);
  }
  for (const diagram of diagrams) {
    for (const node of diagram.nodes) {
      add(node);
      if (node.card?.elements) visitCard(node.card.elements);
    }
  }

  const icons = new Map<string, string>();
  await Promise.all(Array.from(refs, async ([key, icon]) => {
    let mapping = icon.provider && icon.category && icon.file ? icon : await resolveResourceMetadataForType(icon.type);
    if (!mapping && installation.pathname !== "/") {
      mapping = await resolveResourceMetadataForType(icon.type, new URL("resources/", installation).href);
    }
    if (!mapping?.provider || !mapping.category || !mapping.file) return;
    const path = buildResourceIconPath(mapping.provider, mapping.category, mapping.file);
    icons.set(key, path);
  }));

  // The app normally serves /resources at the origin root. A reverse proxy can also mount
  // the entire installation (player and resources) under a directory. Check a real icon.
  let base = new URL("/", installation);
  const sample = icons.values().next().value;
  if (sample && installation.pathname !== "/") {
    const probe = new Image();
    probe.src = new URL(sample, base).href;
    try {
      await probe.decode();
    } catch {
      base = installation;
    }
  }
  for (const [key, path] of icons) icons.set(key, new URL("." + path, base).href);
  return icons;
}

// A file opened from disk can display a remote icon, but cannot read its pixels to match
// the bevel colour. Sample it on the exporting host while it is still same-origin.
async function preserveBevelColors(diagrams: DiagramData[], icons: Map<string, string>) {
  const samples = new Map<string, Promise<string | null>>();
  for (const diagram of diagrams) {
    diagram.nodes = await Promise.all(diagram.nodes.map(async (node) => {
      if (!node.iconBevel || !node.iconBevelMatchIconBackground) return node;
      const url = icons.get(presentationIconKey(node)) ?? node.imageUrl;
      let color = node.iconBevelBlockColor;
      if (!color && url) {
        if (!samples.has(url)) samples.set(url, sampleIconPlateColorFromUrl(url));
        color = await samples.get(url) ?? undefined;
      }
      return { ...node, iconBevelMatchIconBackground: false, iconBevelBlockColor: color };
    }));
  }
}

function playbackSlide(index: number, slide?: Slide): Slide {
  // Never serialize the original delta or thumbnail. They can contain hidden or omitted slides.
  return {
    id: slide?.id ?? String(index),
    title: slide?.title,
    autoZoomLevel: slide?.autoZoomLevel,
    viewPanX: slide?.viewPanX,
    viewPanY: slide?.viewPanY,
    animationState: slide?.animationState,
    createdAt: 0,
    diagramDelta: { version: "1.0", compressed: true, operations: [] },
  };
}

export async function exportHtml(
  selection: { diagram: DiagramData; index: number; slide?: Slide }[],
  slideCount: number,
  title: string,
  options: DiagramEditorExportOptions,
): Promise<Blob> {
  const installation = new URL("./", document.baseURI);
  const response = await fetch(new URL("dw-html-player.json", installation), { cache: "no-cache" });
  if (!response.ok) throw new Error("Could not load the standalone presentation player");
  const { script, css }: { script: string; css: string } = await response.json();
  const diagrams: DiagramData[] = selection.map(({ diagram }, i) => {
    options.onSlideProgress?.(i + 1, selection.length);
    return {
      nodes: diagram.nodes.map((node) => ({ ...node, metaData: undefined })),
      connections: diagram.connections.map((connection) => ({ ...connection, metaData: undefined })),
      canvasBackgroundColor: diagram.canvasBackgroundColor,
      globalProperties: diagram.globalProperties,
    };
  });
  const [icons, fonts] = await Promise.all([
    collectIcons(diagrams, installation),
    buildExportFontEmbedCss(document.getElementById("canvas-container") ?? document.body, {}),
  ]);
  await preserveBevelColors(diagrams, icons);
  const data: HtmlPresentation = {
    theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
    slides: selection.map(({ index, slide }) => playbackSlide(index, slide)),
    diagrams,
    icons: Array.from(icons),
    numbering: { indices: selection.map(({ index }) => index), count: slideCount },
  };

  // Keep user content in inert JSON, separate from the only executable script.
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
  const doc = document.implementation.createHTMLDocument(title);
  doc.documentElement.lang = "en";
  doc.documentElement.className = data.theme;
  doc.head.insertAdjacentHTML("afterbegin", `<meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; img-src https: http: data: blob:; connect-src https: http:; font-src data:; style-src 'unsafe-inline'">`);
  const style = doc.createElement("style");
  style.textContent = css + fonts.replaceAll("<", "\\3c ") + `
    :root { --font-inter: Inter; --font-nunito: Nunito }
    #player { display:grid; place-items:center; height:100dvh }
    #player button { padding:.75rem 1rem; background:hsl(var(--primary)); color:hsl(var(--primary-foreground)); border-radius:.5rem }
  `;
  doc.head.append(style);
  doc.body.className = "font-body antialiased";
  doc.body.innerHTML = '<main id="player"><noscript>Enable JavaScript to view this presentation.</noscript></main>';
  const json = doc.createElement("script");
  json.type = "application/json";
  json.id = "presentation";
  json.textContent = JSON.stringify(data).replaceAll("<", "\\u003c");
  const runtime = doc.createElement("script");
  runtime.setAttribute("nonce", nonce);
  runtime.textContent = script.replace(/<\/script/gi, "<\\/script");
  doc.body.append(json, runtime);
  return new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], { type: "text/html;charset=utf-8" });
}
