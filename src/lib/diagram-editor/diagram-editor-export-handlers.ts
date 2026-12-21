import type { Dispatch, RefObject, SetStateAction } from "react";
import { flushSync } from "react-dom";
import type { DiagramData, PresentationDeck } from "@/lib/types";
import type { BreadcrumbSegment } from "@/components/editor/diagram-breadcrumb";
import type { EditorCanvasHandle } from "@/components/editor/editor-canvas";
import { sanitizeExportBasename } from "@/components/editor/export-dialog";
import type { DiagramEditorExportOptions, DiagramEditorToastFn } from "@/components/editor/diagram-editor-inner-props";
import { waitTwoAnimationFrames } from "@/lib/diagram-editor/editor-support";
import { computeUnionContentBounds, pruneConnectionsToVisibleNodes } from "@/lib/presentation-viewport-fit";
import { projectVisibleDiagram } from "@/lib/presentation-delta";
import { getDiagramAtStack } from "@/lib/sub-diagram-utils";
import { dataUrlToBlob } from "@/lib/utils";
import { getPresentationDeltaMode, resolvePresentationSlideDiagrams } from "@/lib/presentation-slide-chain";

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export interface CreateDiagramExportHandlersParams {
  editorRef: RefObject<EditorCanvasHandle | null>;
  toast: DiagramEditorToastFn;
  setExportDialogOpen: Dispatch<SetStateAction<boolean>>;
  setExportDialogFormat: Dispatch<SetStateAction<DiagramEditorExportOptions["format"]>>;
  activeTab: { name?: string } | null | undefined;
  activeDiagramStack: BreadcrumbSegment[];
  activePresentationDeckId: string | null;
  presentationDecks: PresentationDeck[];
  setExportDiagram: Dispatch<SetStateAction<DiagramData | null>>;
  activePresentationSlideId: string | null;
  presentationDraftDiagram: DiagramData | null;
  tabDiagramData: DiagramData;
  presentationMasterDiagram: DiagramData | null;
}

export interface DiagramExportHandlers {
  handleExportPng: () => Promise<void>;
  handleExportPngSelection: () => Promise<void>;
  handleExportGif: () => Promise<void>;
  handleExportPptx: () => void;
  handleExportHtml: () => void;
  handleExport: (options: DiagramEditorExportOptions) => Promise<void>;
}

/** Ask while the export click still grants user activation, before rendering slides. */
async function pickPngDestination(singleName: string | null) {
  if (singleName && window.showSaveFilePicker) {
    const file = await window.showSaveFilePicker({
      suggestedName: singleName,
      types: [{ description: "PNG Images", accept: { "image/png": [".png"] } }],
    });
    return { file };
  }
  if (!singleName && window.showDirectoryPicker) {
    const directory = await window.showDirectoryPicker({ mode: "readwrite" });
    return { directory };
  }
  return null;
}

function downloadBlob(name: string, blob: Blob) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(blob);
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
  }
}

/**
 * Diagram export — new handlers each call (same as inline `const handleExport = async`).
 * No React hooks: safe to build from `DiagramEditor` render without changing hook order.
 */
export function createDiagramExportHandlers({
  editorRef,
  toast,
  setExportDialogOpen,
  setExportDialogFormat,
  activeTab,
  activeDiagramStack,
  activePresentationDeckId,
  presentationDecks,
  setExportDiagram,
  activePresentationSlideId,
  presentationDraftDiagram,
  tabDiagramData,
  presentationMasterDiagram,
}: CreateDiagramExportHandlersParams): DiagramExportHandlers {
  const handleExportPng = async () => {
    setExportDialogFormat("png");
    setExportDialogOpen(true);
  };

  const handleExportPngSelection = async () => {
    setExportDialogFormat("png");
    setExportDialogOpen(true);
  };

  const handleExportGif = async () => {
    setExportDialogFormat("gif");
    setExportDialogOpen(true);
  };

  const handleExportPptx = () => {
    setExportDialogFormat("pptx");
    setExportDialogOpen(true);
  };

  const handleExportHtml = () => {
    setExportDialogFormat("html");
    setExportDialogOpen(true);
  };

  // A slide may reveal layers hidden on the master. Apply all deltas before filtering.
  function visibleSlides(deck: PresentationDeck) {
    const resolved = resolvePresentationSlideDiagrams(
      presentationMasterDiagram ?? tabDiagramData,
      deck.slides,
      getPresentationDeltaMode(deck),
    );
    const draftIndex = deck.slides.findIndex((slide) => slide.id === activePresentationSlideId);
    if (presentationDraftDiagram && draftIndex > 0) resolved[draftIndex] = presentationDraftDiagram;
    return resolved.map(projectVisibleDiagram);
  }

  const handleExport = async (options: DiagramEditorExportOptions) => {
    const html = options.format === "html";
    if (options.format !== "pptx" && !html) setExportDialogOpen(false);
    if (!editorRef.current) return;

    if (options.format === "gif") {
      await editorRef.current.exportGif({
        backgroundColor: options.backgroundColor,
        quality: options.quality || "medium",
        fps: options.fps,
        durationSeconds: options.durationSeconds,
      });
      return;
    }

    const basename =
      sanitizeExportBasename(options.exportBasename?.trim() || activeTab?.name || "diagram") ||
      "diagram";

    const deck =
      activeDiagramStack.length === 0 && activePresentationDeckId
        ? presentationDecks.find((d) => d.id === activePresentationDeckId)
        : null;
    const totalSlides = deck ? deck.slides.length : 0;
    const indices = options.slideNumbers && totalSlides
      ? [...new Set(options.slideNumbers)].filter(
          (n) => Number.isInteger(n) && n >= 1 && n <= totalSlides,
        ).sort((a, b) => a - b)
      : null;
    if (indices?.length === 0) {
      toast({ variant: "destructive", title: "Export cancelled", description: "No valid slides in range." });
      return;
    }

    if (options.format === "pptx" || html) {
      const extension = "." + options.format;
      const name = basename + extension;
      const mime = html ? "text/html" : PPTX_MIME;
      const formatName = html ? "HTML" : "PowerPoint";
      try {
        // Request the destination while the click still grants user activation.
        const file = await window.showSaveFilePicker?.({
          suggestedName: name,
          types: [{
            description: formatName + " Presentation",
            accept: { [mime]: [extension] },
          }],
        });
        const exportSlides = html
          ? (await import("@/lib/html-export")).exportHtml
          : (await import("@/lib/powerpoint-export")).exportPowerPoint;
        const visible = deck && totalSlides
          ? visibleSlides(deck)
          : [projectVisibleDiagram(getDiagramAtStack(presentationDraftDiagram ?? tabDiagramData, activeDiagramStack))];
        const slides = (indices ?? visible.map((_, i) => i + 1)).map((n) => ({
          diagram: pruneConnectionsToVisibleNodes(visible[n - 1]),
          index: n - 1,
          slide: deck?.slides[n - 1],
        }));
        const content = await exportSlides(slides, visible.length, basename, options);
        const blob = new Blob([content], { type: mime });
        if (file) {
          const writable = await file.createWritable();
          await writable.write(blob);
          await writable.close();
        } else {
          downloadBlob(name, blob);
        }
        toast({ title: "Exported", description: name + (file ? " saved." : " downloaded.") });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
        console.error(formatName + " export failed", error);
        toast({
          variant: "destructive",
          title: formatName + " export failed",
          description: html
            ? "Could not render or save the HTML file. Check the images and save location."
            : "Could not render or save the presentation. Try a lower quality or fewer slides.",
        });
      }
      return;
    }

    if (indices && deck) {
      const fileName = (index: number) => `${basename}-${index}.png`;
      const singleName = indices.length === 1 ? fileName(indices[0]) : null;
      let destination;
      try {
        destination = await pickPngDestination(singleName);
      } catch (error) {
        if (error && typeof error === "object" && "name" in error && error.name === "AbortError") return;
        toast({
          variant: "destructive",
          title: "Export failed",
          description: "Could not access the selected location.",
        });
        return;
      }

      const blobs: { name: string; blob: Blob }[] = [];

      try {
        const visible = visibleSlides(deck);
        const fitBounds = computeUnionContentBounds(visible.map(pruneConnectionsToVisibleNodes));

        for (const slideNum of indices) {
          const index = slideNum - 1;
          flushSync(() => setExportDiagram(visible[index]));
          await waitTwoAnimationFrames();

          const dataUrl = await editorRef.current.captureSnapshotPng({
            backgroundColor: options.backgroundColor,
            quality: options.quality || "medium",
            fitContent: true,
            fitBounds,
          });
          const blob = dataUrlToBlob(dataUrl);
          blobs.push({ name: fileName(slideNum), blob });
        }
      } catch (err) {
        console.error("Multi-slide PNG export failed:", err);
        toast({
          variant: "destructive",
          title: "Export failed",
          description: "Could not export one or more slides.",
        });
        return;
      } finally {
        flushSync(() => setExportDiagram(null));
      }

      let completed = 0;
      try {
        for (const { name, blob } of blobs) {
          if (destination) {
            const handle = destination.file ??
              await destination.directory.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
          } else {
            downloadBlob(name, blob);
          }
          completed++;
        }
      } catch {
        toast({
          variant: "destructive",
          title: "Export failed",
          description: `Could not save ${blobs[completed].name}.` +
            (completed ? ` Saved ${completed} of ${blobs.length} files.` : ""),
        });
        return;
      }

      const action = destination ? "saved" : "downloaded";
      toast({
        title: "Exported",
        description: singleName
          ? `${singleName} ${action}.`
          : `${blobs.length} PNG files ${action} (${basename}-#.png).`,
      });
      return;
    }

    await editorRef.current.exportPng({
      backgroundColor: options.backgroundColor,
      quality: options.quality || "medium",
      selectionOnly: options.selectionOnly,
    });
  };

  return {
    handleExportPng,
    handleExportPngSelection,
    handleExportGif,
    handleExportPptx,
    handleExportHtml,
    handleExport,
  };
}
