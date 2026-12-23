import { processInk } from "@/lib/process-chart-colors";
import { outlookMessage } from "@/lib/outlook-message";
import { calculateLayout } from "@/components/editor/canvas-layout-utils";
import { nodeBoundingBoxForFit } from "@/components/editor/canvas-constants";
import type { CardElementData } from "@/lib/card-types";
import { resolveChartSpecForDisplay } from "@/lib/chart-value-expr";
import { mergeGlobalProperties, resolveGlobalVariables } from "@/lib/global-properties";
import { isGridCellFilled, normalizeGridChartCells } from "@/lib/grid-chart-layout";
import { renderOutlook, type EmailSlide, type OutlookOptions } from "@/lib/outlook-export";
import {
  isSegmentedRectangleNodeType,
  normalizeSegmentedRectangleSections,
  segmentedRectangleSegmentLayout,
} from "@/lib/segmented-rectangle";
import {
  timelineBarSectionResolvedTextAlign,
  timelineBarSectionResolvedVerticalJustify,
  timelineBarSectionThemeHueFill,
} from "@/lib/timeline-bar";
import type { DiagramNodeData, NodeChartSpec, RichTextRun } from "@/lib/types";

type Resolve = (value?: string) => string;
type Cell = HTMLTableCellElement;

// Keep user data in text nodes and individual CSS properties. No diagram HTML, SVG or host URLs are copied.
function table(parent: HTMLElement) {
  const t = parent.ownerDocument.createElement("table");
  t.setAttribute("role", "presentation");
  t.cellPadding = t.cellSpacing = t.border = "0";
  t.width = "100%";
  t.style.cssText = "width:100%;border-collapse:collapse;table-layout:fixed;font-family:Arial,sans-serif";
  parent.append(t);
  return t;
}

function cell(row: HTMLTableRowElement, fill?: string, color?: string) {
  const td = row.insertCell();
  td.align = "center";
  td.vAlign = "middle";
  td.style.cssText = "padding:4px;overflow-wrap:anywhere;line-height:1.3";
  if (fill) td.style.backgroundColor = fill;
  if (color) td.style.color = color;
  else if (fill) td.style.color = processInk(fill);
  return td;
}

function addText(parent: HTMLElement, resolve: Resolve, label?: string, runs?: RichTextRun[]) {
  if (!label && !runs?.length) return;
  const doc = parent.ownerDocument;
  const block = doc.createElement("div");
  let number = 0;
  for (const run of runs?.length ? runs : [{ text: label ?? "" }]) {
    const span = doc.createElement("span");
    if (run.bold) span.style.fontWeight = "bold";
    if (run.italic) span.style.fontStyle = "italic";
    if (run.underline) span.style.textDecoration = "underline";
    if (run.lineFontSize) span.style.fontSize = fontSize(run.lineFontSize);
    if (run.lineFontWeight) span.style.fontWeight = String(run.lineFontWeight);
    resolve(run.text)
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (i) span.append(doc.createElement("br"));
        if (line && run.listType) span.append(run.listType === "bullet" ? "• " : ++number + ". ");
        span.append(line);
      });
    block.append(span);
  }
  parent.append(block);
}

function fontSize(px: number) {
  return Math.min(48, Math.max(12, px)) + "px";
}

function applyTextStyle(td: Cell, node: DiagramNodeData | CardElementData) {
  if (node.textJustify) td.align = node.textJustify === "full" ? "justify" : node.textJustify;
  if (node.textVerticalPosition) td.vAlign = node.textVerticalPosition;
  if (node.textColor) td.style.color = node.textColor;
  if (node.fontSize) td.style.fontSize = fontSize(node.fontSize);
  if (node.fontWeight) td.style.fontWeight = node.fontWeight;
  if (node.fontStyle) td.style.fontStyle = node.fontStyle;
  if (node.textDecoration) td.style.textDecoration = node.textDecoration;
  if (node.fontFamily) td.style.fontFamily = node.fontFamily;
}

type Graphic = (parent: Cell, node: DiagramNodeData, width: number) => Promise<void>;
async function addCard(parent: Cell, item: CardElementData, resolve: Resolve, graphic?: Graphic) {
  applyTextStyle(parent, item);
  const fill = item.style?.backgroundColor ?? item.style?.backgroundColors?.[0];
  if (fill && item.style?.backgroundStyle !== "none") {
    parent.style.backgroundColor = fill;
    if (!item.textColor) parent.style.color = processInk(fill);
  }
  const icon = item.iconRef;
  if (graphic && icon && !icon.emoji) {
    await graphic(parent, { ...icon, id: item.id, x: 0, y: 0, label: "" }, 48);
    return;
  }
  addText(
    parent,
    resolve,
    item.text ?? item.tag ?? icon?.emoji ?? icon?.iconName ?? icon?.type.split(".").pop(),
    item.richText,
  );
  const children = item.children?.filter((c) => c.kind !== "decor" && (c.kind !== "icon-slot" || c.iconRef));
  if (!children?.length) return;
  const parts = table(parent);
  for (const child of children) {
    const row = item.layout?.flexDirection === "row" && parts.rows.length ? parts.rows[0] : parts.insertRow();
    await addCard(cell(row), child, resolve, graphic);
  }
}

function addSegments(td: Cell, n: DiagramNodeData, resolve: Resolve) {
  const segmented = isSegmentedRectangleNodeType(n.type);
  const sections = segmented
    ? normalizeSegmentedRectangleSections(n)
    : (n.timelineBarSections ?? n.pyramidSections ?? []);
  const vertical =
    !!n.pyramidSections || n.segmentedRectanglePlacementOrder === "vertical" || n.timelineBarOrientation === "vertical";
  const bands = table(td);
  const widths = segmentedRectangleSegmentLayout(
    sections,
    100,
    n.segmentedRectangleSizing ?? n.timelineBarSizing ?? "equal",
    0,
  ).widths;
  sections.forEach((s, i) => {
    const fill =
      s.fillStyle === "theme-hue"
        ? timelineBarSectionThemeHueFill(n, sections, i, n.segmentedRectangleHueStepDeg)
        : s.fillStyle === "gradient"
          ? s.fillGradientColors?.[0]
          : s.fillStyle === "none"
            ? undefined
            : s.fill;
    const part = cell(!vertical && i ? bands.rows[0] : bands.insertRow(), fill, s.labelColor ?? n.textColor);
    if (!vertical) part.width = widths[i] + "%";
    part.align = timelineBarSectionResolvedTextAlign(s, i, sections, n);
    const align = timelineBarSectionResolvedVerticalJustify(s, i, sections, n);
    part.vAlign = align === "center" ? "middle" : align === "flex-start" ? "top" : "bottom";
    part.style.padding = "10px 4px";
    addText(part, resolve, s.label, s.richLabel);
    addText(part, resolve, s.tickLabel);
  });
}

function meter(parent: Cell, value: number, fill = "#2563eb", background = "#e5e7eb") {
  const row = table(parent).insertRow();
  const percent = Math.max(0, Math.min(value, 100));
  for (const [width, color] of [
    [percent, fill],
    [100 - percent, background],
  ] as const) {
    if (!width) continue;
    const bar = cell(row, color);
    bar.width = width + "%";
    bar.style.cssText += ";padding:0;height:12px;line-height:12px;font-size:1px";
    bar.textContent = "\u00a0";
  }
}

function addChart(td: Cell, chart: NodeChartSpec, resolve: Resolve) {
  if ("title" in chart) addText(td, resolve, chart.title, chart.richTitle);
  if (chart.kind === "grid") {
    const grid = table(td);
    grid.removeAttribute("role");
    const cells = normalizeGridChartCells(chart.cells, chart.cols, chart.rows);
    if (chart.columnTitles?.length) {
      const row = grid.insertRow();
      if (chart.rowTitles?.length) cell(row);
      chart.columnTitles
        .slice(0, chart.cols)
        .forEach((text, i) => addText(cell(row), resolve, text, chart.richColumnTitles?.[i]));
    }
    for (let y = 0; y < chart.rows; y++) {
      const row = grid.insertRow();
      if (chart.rowTitles?.length) addText(cell(row), resolve, chart.rowTitles[y], chart.richRowTitles?.[y]);
      for (let x = 0; x < chart.cols; x++) {
        const entry = cells[y * chart.cols + x];
        const part = cell(
          row,
          isGridCellFilled(entry) ? (entry.color ?? entry.gradientColors?.[0] ?? "#dbeafe") : undefined,
          entry.labelColor,
        );
        part.style.border = "1px solid #cbd5e1";
        addText(part, resolve, entry.text, entry.richText);
      }
    }
  } else if ("series" in chart) {
    const rows = chart.series.flatMap((s) => {
      const values = "values" in s ? s.values : [s.value];
      return values.map((value, i) => {
        const category = "categoryLabels" in chart ? chart.categoryLabels?.[i] : undefined;
        return {
          name: [category ?? (values.length > 1 ? String(i + 1) : ""), s.name].filter(Boolean).join(" · "),
          value,
          color: s.color,
        };
      });
    });
    const max = rows.reduce((m, r) => Math.max(m, Math.abs(r.value)), 0) || 1;
    const series = table(td);
    for (const { name, value, color } of rows) {
      const row = series.insertRow();
      addText(cell(row), resolve, name);
      if (chart.kind === "bar") meter(cell(row), (Math.abs(value) * 100) / max, color);
      cell(row).textContent = String(value);
    }
  } else if (chart.kind === "gantt") {
    for (const row of chart.rows) {
      addText(td, resolve, row.label);
      for (const bar of chart.bars.filter((b) => b.rowId === row.id))
        addText(
          td,
          resolve,
          [
            bar.label,
            (chart.columnTitles?.[Math.floor(bar.start)] ?? bar.start) +
              "–" +
              (chart.columnTitles?.[Math.ceil(bar.end) - 1] ?? bar.end),
          ]
            .filter(Boolean)
            .join(" "),
        );
    }
  } else {
    if (chart.kind === "loop") addText(td, resolve, chart.subtitle, chart.richSubtitle);
    for (const item of chart.items) {
      addText(td, resolve, item.title, item.richTitle);
      addText(td, resolve, item.subtitle, item.richSubtitle);
    }
  }
}

function needsImage(n: DiagramNodeData) {
  if (
    n.rotation ||
    n.vectorPath ||
    n.imageUrl ||
    n.userDefinedObjectId ||
    ["gradient", "mesh_gradient", "frosted"].includes(n.backgroundStyle ?? "") ||
    n.borderStyle === "gradient" ||
    n.progressFillStyle === "gradient" ||
    n.progressTrackStyle === "gradient"
  )
    return true;
  if (n.chart) return n.chart.kind !== "grid";
  if (n.card || n.type.startsWith("generic.text.") || n.emoji) return false;
  if (isSegmentedRectangleNodeType(n.type))
    return n.segmentedRectangleSections?.some((s) => s.fillStyle === "gradient");
  return !["generic.object.rectangle", "generic.object.rounded-rectangle", "generic.object.progress-bar"].includes(
    n.type,
  );
}

function nameOf(n: DiagramNodeData) {
  return n.label || n.emoji || n.iconName || n.headingLabel || n.type.split(".").pop();
}

// Group nodes sharing a horizontal band, then wrap long rows for narrow reading panes.
function readingRows(slide: EmailSlide) {
  const items = calculateLayout(slide.diagram).processedNodes.map((node) => ({ node, ...nodeBoundingBoxForFit(node) }));
  items.sort((a, b) => a.minY - b.minY);
  const rows: (typeof items)[] = [];
  let bottom = -Infinity;
  for (const item of items) {
    if (item.minY + (item.maxY - item.minY) * 0.25 >= bottom) {
      rows.push([]);
      bottom = item.maxY;
    }
    rows[rows.length - 1].push(item);
    bottom = Math.min(bottom, item.maxY);
  }
  return rows.flatMap((row) => {
    row.sort((a, b) => a.minX - b.minX);
    return Array.from({ length: Math.ceil(row.length / 4) }, (_, i) => row.slice(i * 4, i * 4 + 4));
  });
}

async function inlineGraphic(
  parent: Cell,
  node: DiagramNodeData,
  width: number,
  slide: EmailSlide,
  slideCount: number,
  options: OutlookOptions,
  signal: AbortSignal,
  resolve: Resolve,
) {
  const diagram = { ...slide.diagram, nodes: [node], connections: [] };
  const { blob } = await renderOutlook(
    [{ ...slide, diagram }],
    slideCount,
    { ...options, format: "png", width, padding: 0 },
    signal,
    () => {},
  );
  const img = parent.ownerDocument.createElement("img");
  img.src = await new Promise<string>((done, reject) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  img.alt = resolve(nameOf(node));
  img.width = width;
  img.style.cssText = "max-width:100%;height:auto;border:0;vertical-align:middle";
  parent.append(img);
}

function linkContent(td: Cell, url: string) {
  if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) return;
  const anchor = td.ownerDocument.createElement("a");
  try {
    anchor.href = new URL(url).href;
  } catch {
    return;
  }
  anchor.style.color = "inherit";
  anchor.append(...Array.from(td.childNodes));
  td.append(anchor);
}

function plainText(el: Element): string {
  if (el.tagName === "IMG") return el.getAttribute("alt") ?? "";
  if (el.tagName === "BR") return "\n";
  const text = Array.from(el.childNodes, (child) =>
    child instanceof Element ? plainText(child) : child.textContent,
  ).join("");
  if (el.tagName === "A") return text.trim() + " (" + el.getAttribute("href") + ")\n";
  if (el.tagName === "TD") return text.trim() + "\t";
  if (el.tagName === "TR" || el.tagName === "DIV") return text.trim() + "\n";
  return text;
}

export async function renderOutlookHtml(
  slide: EmailSlide,
  slideCount: number,
  options: OutlookOptions,
  hybrid: boolean,
  signal: AbortSignal,
) {
  const { diagram, index } = slide;
  const context = { slideIndex: index, slideCount };
  const globals = mergeGlobalProperties(diagram.globalProperties, context);
  const resolve: Resolve = (text = "") => resolveGlobalVariables(text, globals, context);
  const rows = readingRows(slide);
  if (!rows.length) throw new Error("Choose a diagram or selection with visible content.");
  const doc = document.implementation.createHTMLDocument("Diagram Weaver");
  const outer = table(doc.body);
  outer.width = String(options.width);
  outer.style.maxWidth = options.width + "px";
  const dark =
    options.background === "dark" ||
    (options.background === "current" && document.documentElement.classList.contains("dark"));
  const fill =
    options.background === "transparent"
      ? undefined
      : (options.background === "current" && diagram.canvasBackgroundColor) || (dark ? "#111827" : "#ffffff");
  const layout = cell(outer.insertRow(), fill, fill ? processInk(fill) : "#111827");
  layout.style.padding = options.padding + "px";
  layout.style.fontSize = "15px";
  const edges = new Set(diagram.connections);
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  const arrow = (e: (typeof diagram.connections)[number], reverse = false) => {
    const end = !!(e.toArrow || e.arrow);
    const symbol = e.fromArrow && end ? "↔" : !e.fromArrow && !end ? "—" : end !== reverse ? "→" : "←";
    return symbol;
  };
  const graphic: Graphic | undefined = hybrid
    ? (parent, node, width) => inlineGraphic(parent, node, width, slide, slideCount, options, signal, resolve)
    : undefined;
  async function renderItem(slot: Cell, { node: n, minX, maxX }: (typeof rows)[number][number], columns: number) {
    signal.throwIfAborted();
    const td = cell(table(slot).insertRow());
    if (graphic && needsImage(n)) {
      const width = Math.max(
        1,
        Math.floor(Math.min(maxX - minX, (options.width - 2 * options.padding) / columns - 16)),
      );
      await graphic(td, n, width);
    } else {
      const bg = n.backgroundStyle === "none" ? undefined : (n.backgroundColors?.[0] ?? n.backgroundColor);
      if (bg) {
        td.style.backgroundColor = bg;
        td.style.color = processInk(bg, n.textColor);
      }
      if (n.borderStyle !== "none" && n.borderColor) {
        td.style.border = "1px solid";
        td.style.borderColor = n.borderColor;
      }
      applyTextStyle(td, n);
      if (n.tag) addText(td, resolve, n.tag);
      if (n.headingLabel)
        addText(
          cell(table(td).insertRow(), n.headingBackgroundColor, n.headingTextColor),
          resolve,
          n.headingLabel,
          n.richHeadingLabel,
        );
      if (n.card) await addCard(td, n.card.elements, resolve, graphic);
      else if (n.chart) addChart(td, resolveChartSpecForDisplay(n.chart, globals, context).chart, resolve);
      else if (isSegmentedRectangleNodeType(n.type) || n.timelineBarSections || n.pyramidSections)
        addSegments(td, n, resolve);
      else if (n.timelineEntries?.length) {
        for (const entry of n.timelineEntries) {
          addText(td, resolve, [entry.year, entry.title].filter(Boolean).join(" · "));
          addText(td, resolve, entry.label, entry.richLabel);
        }
      } else if (n.type.endsWith(".progress-bar")) {
        addText(td, resolve, n.label, n.richLabel);
        const value = Math.max(0, Math.min(100, n.progressPercent ?? 62));
        meter(td, value, n.progressFillColors?.[0] ?? "#22c55e", n.progressTrackColors?.[0] ?? bg);
        if (n.progressShowPercent !== false) addText(td, resolve, value + "%");
      } else {
        if (n.emoji && n.label) addText(td, resolve, n.emoji);
        addText(td, resolve, n.label || (needsImage(n) || n.emoji ? nameOf(n) : ""), n.richLabel);
      }
    }
    if (columns > 2 && n.type.startsWith("generic.text.") && (n.fontSize ?? 0) > 18) {
      td.style.fontSize = "18px";
    }
    if (n.linkUrl) linkContent(td, resolve(n.linkUrl).trim());
  }

  for (let r = 0; r < rows.length; r++) {
    const group = rows[r];
    const row = table(layout).insertRow();
    // Keep aligned captions with their graphics when mobile readers stack the columns.
    const captions: typeof rows = [];
    if (group.length > 1 && group.some((item) => !item.node.type.startsWith("generic.text."))) {
      while (
        rows[r + 1]?.length === group.length &&
        rows[r + 1].every((item, i) => {
          const base = group[i];
          const center = (item.minX + item.maxX) / 2;
          return item.node.type.startsWith("generic.text.") && center >= base.minX && center <= base.maxX;
        })
      )
        captions.push(rows[++r]);
    }
    for (const [i, item] of group.entries()) {
      if (i) {
        const left = group[i - 1].node.id;
        const right = item.node.id;
        const edge = [...edges].find((e) => (e.from === left && e.to === right) || (e.to === left && e.from === right));
        if (edge) {
          const connector = cell(row);
          connector.className = "dw-email-column";
          connector.width = edge.text ? "15%" : "6%";
          connector.style.padding = "4px 0";
          const symbol = doc.createElement("span");
          symbol.className = "dw-email-arrow";
          symbol.textContent = arrow(edge, edge.to === left);
          if (edge.text) connector.append(resolve(edge.text), " ");
          connector.append(symbol);
          edges.delete(edge);
        }
      }
      const slot = cell(row);
      slot.className = "dw-email-column";
      if (group.length > 1) slot.style.padding = "4px 2px";
      await renderItem(slot, item, group.length);
      for (const caption of captions) await renderItem(slot, caption[i], group.length);
    }
  }
  for (const edge of edges) {
    const from = nodes.get(edge.from),
      to = nodes.get(edge.to);
    if (from && to)
      addText(
        layout,
        (s) => s ?? "",
        [resolve(nameOf(from)), resolve(edge.text), arrow(edge), resolve(nameOf(to))].filter(Boolean).join(" "),
      );
  }
  signal.throwIfAborted();
  // Clients that strip media queries retain the inline desktop table layout.
  const responsive =
    "<style>@media screen and (max-width:480px){td.dw-email-column{display:block!important;width:auto!important}.dw-email-arrow{display:inline-block;transform:rotate(90deg)}}</style>";
  const fragment = outer.outerHTML;
  const text = plainText(outer).trim();
  const html = [
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';img-src data:;style-src \'unsafe-inline\';base-uri \'none\'"><title>Diagram Weaver</title>',
    responsive,
    '</head><body style="margin:0">',
    fragment,
    "</body></html>",
  ].join("");
  const blob = new Blob([html], { type: "text/html" });
  return {
    blob,
    html,
    fragment: responsive + fragment,
    text,
    images: doc.images.length,
    message: () => outlookMessage(outer, text, responsive),
  };
}
