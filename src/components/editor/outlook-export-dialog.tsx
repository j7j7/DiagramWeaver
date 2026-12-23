"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, Loader2, Mail, Monitor, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { sanitizeExportBasename } from "@/components/editor/export-dialog";
import { projectVisibleDiagram } from "@/lib/presentation-delta";
import { pruneConnectionsToVisibleNodes } from "@/lib/presentation-viewport-fit";
import { hasMovingFlow, renderOutlook, type EmailSlide, type OutlookOptions } from "@/lib/outlook-export";
import { renderOutlookHtml } from "@/lib/outlook-html";
import type { DiagramData, Slide } from "@/lib/types";

interface Props {
  onClose: () => void;
  name: string;
  diagram: DiagramData;
  selectedIds: Set<string>;
  slides: Slide[];
  slideDiagrams: DiagramData[];
  activeIndex: number;
}

const formats = [
  ["png", "Static PNG", "Match the canvas appearance in one image."],
  ["gif", "Animated GIF", "Show moving connections or a sequence of slides."],
  ["html", "Editable HTML", "Edit text and tables in Outlook. Icons become labels and charts become bars or values."],
  ["hybrid", "Hybrid", "Keep simple text and tables editable. Embed icons, complex shapes and charts as pictures."],
] as const;
type Format = (typeof formats)[number][0];
type Result = (Awaited<ReturnType<typeof renderOutlook>> | Awaited<ReturnType<typeof renderOutlookHtml>>) & {
  url: string;
};

function download(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const defaults: OutlookOptions = {
  width: 600,
  scale: 2,
  padding: 16,
  background: "white",
  format: "png",
  seconds: 3,
  fps: 8,
  loop: true,
};

export default function OutlookExportDialog(props: Props) {
  // Keep a stable snapshot while the editor updates thumbnails or animation state behind the dialog.
  const [source] = useState(props);
  const { diagram, selectedIds, slides, slideDiagrams, activeIndex } = source;
  const hasSelection = diagram.nodes.some((node) => selectedIds.has(node.id));
  const [scope, setScope] = useState(hasSelection ? "selection" : "current");
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(slides.length);
  const [options, setOptions] = useState<OutlookOptions>(() => ({
    ...defaults,
    background:
      diagram.canvasBackgroundColor || document.documentElement.classList.contains("dark") ? "current" : "white",
  }));
  const [format, setFormat] = useState<Format>("png");
  const [custom, setCustom] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [generate, setGenerate] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "blocked">("idle");
  const gif = format === "gif";
  const html = format === "html" || format === "hybrid";
  const sequence = scope === "sequence";
  const invalidRange =
    sequence && (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > slides.length || from >= to);
  const invalidWidth = !Number.isInteger(options.width) || options.width < 240 || options.width > 1200;

  const content = useMemo(() => {
    if (invalidRange) return [];
    const makeSlide = (index: number): EmailSlide => {
      const data = index === activeIndex ? diagram : projectVisibleDiagram(slideDiagrams[index]);
      const nodes = scope === "selection" ? data.nodes.filter((node) => selectedIds.has(node.id)) : data.nodes;
      return {
        diagram: pruneConnectionsToVisibleNodes({ ...data, nodes }),
        animation: slides[index]?.animationState,
        index,
      };
    };
    return sequence
      ? Array.from({ length: to - from + 1 }, (_, i) => makeSlide(from - 1 + i))
      : [makeSlide(activeIndex)];
  }, [activeIndex, diagram, from, invalidRange, scope, selectedIds, sequence, slideDiagrams, slides, to]);

  useEffect(() => {
    setResult(null);
    setError("");
    setCopyStatus("idle");
    const abort = new AbortController();
    const { signal } = abort;
    let url: string | undefined;
    if (invalidRange || invalidWidth) return;
    setProgress(generate ? "Preparing GIF…" : "Preparing preview…");
    const timer = window.setTimeout(async () => {
      try {
        const output = html
          ? await renderOutlookHtml(content[0], slides.length || 1, options, format === "hybrid", signal)
          : await renderOutlook(
              content,
              slides.length || 1,
              generate ? options : { ...options, format: "png" },
              signal,
              (message) => {
                if (!signal.aborted) setProgress(message);
              },
            );
        if (signal.aborted) return;
        url = URL.createObjectURL(output.blob);
        setResult({ ...output, url });
      } catch (err) {
        if (!signal.aborted)
          setError(err instanceof Error ? err.message : "Could not render this graphic. Check image access.");
      } finally {
        if (!signal.aborted) setProgress("");
      }
    }, 150);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [content, generate, options, slides.length, invalidWidth, invalidRange, html, format]);

  function update(patch: Partial<OutlookOptions>) {
    setGenerate(false);
    setOptions((prev) => ({ ...prev, ...patch }));
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem(
          "fragment" in result
            ? {
                "text/html": new Blob([result.fragment], { type: "text/html" }),
                "text/plain": new Blob([result.text], { type: "text/plain" }),
              }
            : { "image/png": result.blob },
        ),
      ]);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("blocked");
    }
  }

  const busy = generate && !!progress;
  const message = invalidRange
    ? "Choose at least two slides in order."
    : invalidWidth
      ? "Enter a width of 240 to 1200 pixels."
      : error;
  const ready = result && (!gif || generate);
  const name = sanitizeExportBasename(source.name) + (html ? ".html" : "." + format);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent showCloseButton={false} className="max-h-[92dvh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            Export for Outlook
          </DialogTitle>
          <DialogDescription>Recipients don’t need access to Diagram Weaver or your icon library.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-5 md:grid-cols-[15rem_minmax(0,1fr)]">
          <fieldset className="min-w-0 space-y-3" disabled={busy}>
            <div className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1">
              {formats.map(([mode, label]) => (
                <Button
                  key={mode}
                  size="sm"
                  className="px-1 text-xs"
                  variant={format === mode ? "default" : "ghost"}
                  aria-pressed={format === mode}
                  onClick={() => {
                    if (mode !== "gif" && sequence) setScope("current");
                    setFormat(mode);
                    update({
                      format: mode === "gif" ? "gif" : "png",
                      scale: mode === "gif" ? 1 : 2,
                      background: mode === "gif" && options.background === "transparent" ? "white" : options.background,
                    });
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {formats.find(([mode]) => mode === format)?.[2]}
            </p>
            <Label className="grid gap-1.5">
              Content
              <select
                className={selectClass}
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value);
                  setGenerate(false);
                }}
              >
                {hasSelection && <option value="selection">Selected items</option>}
                <option value="current">{slides.length > 1 ? "Current slide" : "Entire diagram"}</option>
                {gif && slides.length > 1 && <option value="sequence">Slide sequence</option>}
              </select>
            </Label>
            {sequence && (
              <div className="grid grid-cols-2 gap-2">
                <Label className="grid gap-1.5">
                  From slide
                  <Input
                    type="number"
                    min={1}
                    max={slides.length}
                    value={from || ""}
                    onChange={(e) => {
                      setFrom(+e.target.value);
                      setGenerate(false);
                    }}
                  />
                </Label>
                <Label className="grid gap-1.5">
                  To slide
                  <Input
                    type="number"
                    min={1}
                    max={slides.length}
                    value={to || ""}
                    onChange={(e) => {
                      setTo(+e.target.value);
                      setGenerate(false);
                    }}
                  />
                </Label>
              </div>
            )}
            <div className={format === "html" ? "grid" : "grid grid-cols-2 gap-2"}>
              <Label className="grid gap-1.5">
                Email width
                <select
                  className={selectClass}
                  value={custom ? "custom" : options.width}
                  onChange={(e) => {
                    setCustom(e.target.value === "custom");
                    if (e.target.value !== "custom") update({ width: +e.target.value });
                  }}
                >
                  {[480, 600, 800].map((w) => (
                    <option value={w} key={w}>
                      {w} px
                    </option>
                  ))}
                  <option value="custom">Custom</option>
                </select>
              </Label>
              {format !== "html" && (
                <Label className="grid gap-1.5">
                  Resolution
                  <select
                    className={selectClass}
                    value={options.scale}
                    onChange={(e) => update({ scale: +e.target.value })}
                  >
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                  </select>
                </Label>
              )}
            </div>
            {custom && (
              <Label className="grid gap-1.5">
                Custom width (px)
                <Input
                  type="number"
                  min={240}
                  max={1200}
                  value={options.width || ""}
                  onChange={(e) => update({ width: +e.target.value })}
                />
              </Label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Label className="grid gap-1.5">
                Background
                <select
                  className={selectClass}
                  value={options.background}
                  onChange={(e) => update({ background: e.target.value as OutlookOptions["background"] })}
                >
                  <option value="white">White</option>
                  <option value="dark">Dark</option>
                  <option value="current">Canvas</option>
                  {!gif && <option value="transparent">Transparent</option>}
                </select>
              </Label>
              <Label className="grid gap-1.5">
                Padding
                <select
                  className={selectClass}
                  value={options.padding}
                  onChange={(e) => update({ padding: +e.target.value })}
                >
                  {[0, 8, 16, 32].map((n) => (
                    <option key={n} value={n}>
                      {n} px
                    </option>
                  ))}
                </select>
              </Label>
            </div>
            {gif && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Label className="grid gap-1.5">
                    {sequence ? "Sec / slide" : "Duration"}
                    <select
                      className={selectClass}
                      value={options.seconds}
                      onChange={(e) => update({ seconds: +e.target.value })}
                    >
                      {[1, 2, 3, 4, 5, 8, 10].map((n) => (
                        <option value={n} key={n}>
                          {n} s
                        </option>
                      ))}
                    </select>
                  </Label>
                  <Label className="grid gap-1.5">
                    Frame rate
                    <select
                      className={selectClass}
                      value={options.fps}
                      onChange={(e) => update({ fps: +e.target.value })}
                    >
                      {[4, 8, 12, 15].map((n) => (
                        <option value={n} key={n}>
                          {n} fps
                        </option>
                      ))}
                    </select>
                  </Label>
                </div>
                <Label className="flex items-center gap-2">
                  <input type="checkbox" checked={options.loop} onChange={(e) => update({ loop: e.target.checked })} />
                  Loop animation
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {sequence
                    ? "Slides crossfade in order. Compatible charts animate between values."
                    : content[0] && hasMovingFlow(content[0])
                      ? "Plays the configured connection animations."
                      : "Reveals the graphic from left to right."}{" "}
                  The first frame shows the complete graphic.
                </p>
              </>
            )}
          </fieldset>
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-sm font-medium">{gif && !generate ? "First frame" : "Preview"}</span>
              <div className="flex gap-1">
                <Button
                  variant={mobile ? "ghost" : "secondary"}
                  size="sm"
                  aria-pressed={!mobile}
                  onClick={() => setMobile(false)}
                >
                  <Monitor className="mr-1 h-4 w-4" />
                  Desktop
                </Button>
                <Button
                  variant={mobile ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={mobile}
                  onClick={() => setMobile(true)}
                >
                  <Smartphone className="mr-1 h-4 w-4" />
                  Mobile
                </Button>
              </div>
            </div>
            <div className="flex max-h-[46vh] min-h-40 flex-1 flex-col overflow-auto rounded-md border bg-muted p-3">
              {message ? (
                <p role="alert" className="m-auto text-sm text-destructive">
                  {message}
                </p>
              ) : result && "fragment" in result ? (
                <iframe
                  sandbox=""
                  title="Outlook HTML preview"
                  className="mx-auto min-h-[36vh] max-w-full flex-1 border-0 bg-white"
                  style={{ width: mobile ? Math.min(options.width, 320) : options.width }}
                  srcDoc={result.html}
                />
              ) : result ? (
                // eslint-disable-next-line @next/next/no-img-element -- Preview the encoded blob, including GIF playback.
                <img
                  className="m-auto h-auto max-w-full"
                  style={{ width: mobile ? Math.min(options.width, 320) : options.width }}
                  alt="Outlook email preview"
                  src={result.url}
                />
              ) : (
                <p role="status" className="m-auto flex items-center gap-2 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {progress}
                </p>
              )}
            </div>
            {ready && (
              <p className="text-sm tabular-nums">
                {"fragment" in result
                  ? result.images
                    ? result.images + (result.images === 1 ? " embedded image" : " embedded images")
                    : "Text and tables"
                  : result.width + " × " + result.height + " px"}{" "}
                · {(result.blob.size / 1024).toFixed(1)} KB
                {result.blob.size > 1024 * 1024 && (
                  <span className="ml-2 text-muted-foreground">Try a smaller width for email.</span>
                )}
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {html
                ? format === "hybrid"
                  ? "Paste into an HTML message. If Outlook removes pictures, download EML to include them inline in compatible mail apps."
                  : "Paste into an HTML message to edit the text. Table sizes and spacing may change in Outlook."
                : gif
                  ? "Download the GIF, then use Insert → Pictures in Outlook. Some readers see only the first frame."
                  : "Paste into the email body or use Insert → Pictures. Outlook may resize the image."}
            </p>
            {copyStatus === "blocked" && (
              <p role="alert" className="text-sm">
                Clipboard access was blocked.{" "}
                {html
                  ? "Open the downloaded HTML and copy its contents."
                  : "Download the PNG and insert it as a picture."}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={props.onClose}>
            {busy ? "Cancel" : "Close"}
          </Button>
          {gif && !generate ? (
            <Button disabled={!result} onClick={() => setGenerate(true)}>
              Create GIF
            </Button>
          ) : (
            <>
              {html && (
                <Button
                  variant="outline"
                  disabled={!ready}
                  onClick={() => {
                    if (!result || !("fragment" in result)) return;
                    const url = URL.createObjectURL(result.message());
                    download(url, sanitizeExportBasename(source.name) + ".eml");
                    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
                  }}
                >
                  <Download className="mr-2 h-4 w-4" />
                  Download EML
                </Button>
              )}
              <Button
                variant={gif ? "default" : "outline"}
                disabled={!ready}
                onClick={() => {
                  if (!ready) return;
                  download(result.url, name);
                }}
              >
                <Download className="mr-2 h-4 w-4" />
                Download {html ? "HTML" : format.toUpperCase()}
              </Button>
              {!gif && (
                <Button disabled={!ready} onClick={copy}>
                  {copyStatus === "copied" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                  {copyStatus === "copied" ? "Copied" : "Copy for Outlook"}
                </Button>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
