import type { PresentationDeck, DiagramData } from "@/lib/types";
import { ensureDiagramLayersPersisted } from "@/lib/layers-utils";
import type { DiagramJsonWithPresentations } from "@/lib/diagram-editor/editor-support";
import {
  dedupeSlideRefSets,
  buildBaseNodeMap,
  canCompressNodeReplaceToIds,
  canCompressLayerReplaceToVisibleIds,
  stripConnectionDefaults,
} from "@/lib/diagram-editor/editor-support";
import type {
  CompactDeckV2,
  CompactSlideV2,
  CompactOperation,
  CompactOpCode,
  CompactAnimationStateV2,
} from "@/lib/diagram-editor/editor-support";
import { stripPresentationImagesForHistory } from "@/lib/editor-history-snapshot";
import { migratePresentationDeckToMaster } from "@/lib/presentation-slide-chain";
import type { TabState } from "@/hooks/use-diagram-tabs";
import type { DiagramEditorToastFn } from "@/components/editor/diagram-editor-inner-props";
import { prepareDiagramDataForJsonExport } from "@/lib/user-defined-objects";
import {
  IMPORT_MAX_JSON_BYTES, IMPORT_MAX_SUB_DIAGRAM_DEPTH, assertSubDiagramDepthWithinLimit,
  formatImportMaxJsonSizeMb, getUtf8ByteLength,
} from "@/lib/import-json-limits";

function getFilenameStem(filename: string) {
  return filename.replace(/\.[^.]+$/, "") || filename;
}

function downloadJson(json: string, filename: string) {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  try {
    // A cancelled click must not count as a save on download-only browsers.
    return a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  } finally {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}

export interface CreateDiagramSaveHandlerParams {
  activeTabId: string | null;
  getTab: (tabId: string) => TabState | null;
  updateTab: (tabId: string, updates: Partial<TabState>) => void;
  canSaveTab?: (tabId: string) => boolean;
  confirmDownload?: (filename: string) => Promise<boolean>;
  markTabAsSaved: (tabId: string, savedDataHash: string, slidesChanged: boolean) => void;
  toast: DiagramEditorToastFn;
  getPresentationForTab: (tabId: string) => {
    masterDiagram: DiagramData | null;
    draftDiagram?: DiagramData | null;
    decks: PresentationDeck[];
    activeDeckId: string | null;
  } | undefined;
}

/**
 * Returns save-to-JSON (compact presentations) — new function each call (same as inline `const handleSave = async`).
 * No React hooks: safe to assign from `DiagramEditor` render without changing hook order.
 */
export function createDiagramSaveHandler({
  activeTabId,
  canSaveTab,
  confirmDownload,
  getTab,
  updateTab,
  markTabAsSaved,
  toast,
  getPresentationForTab,
}: CreateDiagramSaveHandlerParams): (tabId?: string) => Promise<boolean> {
  return async (tabId?: string): Promise<boolean> => {
    const targetTabId = (typeof tabId === "string" ? tabId : undefined) ?? activeTabId;
    if (!targetTabId || (canSaveTab && !canSaveTab(targetTabId))) return false;
    const targetTab = getTab(targetTabId);
    if (!targetTab) return false;
    let diagramToSave: DiagramData;
    try {
      assertSubDiagramDepthWithinLimit(targetTab.diagramData);
      diagramToSave = prepareDiagramDataForJsonExport(ensureDiagramLayersPersisted(targetTab.diagramData));
      // The library may have gained deeper links since this object was placed.
      if (diagramToSave !== targetTab.diagramData) assertSubDiagramDepthWithinLimit(diagramToSave);
    } catch {
      toast({
        variant: "destructive",
        title: "Diagram not saved",
        description: `Reduce sub-diagram nesting to ${IMPORT_MAX_SUB_DIAGRAM_DEPTH} levels so the file can be reopened.`,
      });
      return false;
    }

    const presentation = getPresentationForTab(targetTabId);
    const presentationDecks = presentation?.decks ?? [];
    const activePresentationDeckId = presentation?.activeDeckId;
    // References must resolve against the exact diagram in this file, including hidden layers.
    const baseNodeMap = buildBaseNodeMap(diagramToSave);

    // Save & Close can run before a restored background tab has ever been activated.
    // Compact files store every slide relative to the saved base diagram.
    const compactDecks: CompactDeckV2[] = presentationDecks.map((source) => {
      const deck = migratePresentationDeckToMaster(source, diagramToSave);
      const rawSlides: CompactSlideV2[] = deck.slides.map((slide, index) => {
        const compactRefs: CompactSlideV2["r"] = {};
        const compactOps: CompactOperation[] = [];

        // The reader appends compact references after ordinary operations. Only the
        // last edit of a branch can move there without overriding a later edit.
        const operations = slide.diagramDelta.operations || [];
        const lastEdit = new Map<string, number>();
        operations.forEach(({ path }, i) => {
          const [branch] = path.replace(/^\//, "").split("/", 1);
          if (branch) lastEdit.set(branch, i);
          else lastEdit.clear(); // root replacement
        });

        for (const [i, operation] of operations.entries()) {
          if (i === lastEdit.get("nodes") && operation.op === "replace" && operation.path === "/nodes") {
            const compressedIds = canCompressNodeReplaceToIds(operation.value, baseNodeMap);
            if (compressedIds) {
              compactRefs.n = compressedIds;
              continue;
            }
          }

          if (i === lastEdit.get("layers") && operation.op === "replace" && operation.path === "/layers/layers") {
            const compressedVisibleLayerIds = canCompressLayerReplaceToVisibleIds(
              operation.value,
              diagramToSave.layers,
            );
            if (compressedVisibleLayerIds) {
              compactRefs.l = compressedVisibleLayerIds;
              continue;
            }
          }

          if (
            i === lastEdit.get("connections") &&
            operation.op === "replace" &&
            operation.path === "/connections" &&
            Array.isArray(operation.value)
          ) {
            compactRefs.c = (
              operation.value as DiagramData["connections"]
            ).map(stripConnectionDefaults);
            continue;
          }

          const code: CompactOpCode =
            operation.op === "add" ? 0 : operation.op === "remove" ? 1 : 2;
          compactOps.push(
            operation.value === undefined
              ? [code, operation.path]
              : [code, operation.path, operation.value],
          );
        }

        const animationState = slide.animationState;
        const compactAnimation: CompactAnimationStateV2 | undefined = animationState
          ? {
              e: animationState.enabled ? undefined : 0,
              f:
                animationState.filterSourceIds &&
                animationState.filterSourceIds.length > 0
                  ? animationState.filterSourceIds
                  : undefined,
              x:
                animationState.disabledSourceIds &&
                animationState.disabledSourceIds.length > 0
                  ? animationState.disabledSourceIds
                  : undefined,
            }
          : undefined;

        const hasCompactAnimation = Boolean(
          compactAnimation &&
            (compactAnimation.e !== undefined ||
              (compactAnimation.f && compactAnimation.f.length > 0) ||
              (compactAnimation.x && compactAnimation.x.length > 0)),
        );

        const defaultTitle = `Snapshot ${index + 1}`;
        return {
          d: compactOps.length > 0 ? { o: compactOps } : undefined,
          r: compactRefs.n || compactRefs.l || compactRefs.c ? compactRefs : undefined,
          t: slide.title && slide.title !== defaultTitle ? slide.title : undefined,
          description: slide.description,
          visibleLayerIds: slide.visibleLayerIds,
          a: hasCompactAnimation ? compactAnimation : undefined,
          z:
            typeof slide.autoZoomLevel === "number" && Number.isFinite(slide.autoZoomLevel)
              ? Number(slide.autoZoomLevel.toFixed(4))
              : undefined,
          px:
            typeof slide.viewPanX === "number" && Number.isFinite(slide.viewPanX)
              ? Number(slide.viewPanX.toFixed(2))
              : undefined,
          py:
            typeof slide.viewPanY === "number" && Number.isFinite(slide.viewPanY)
              ? Number(slide.viewPanY.toFixed(2))
              : undefined,
        };
      });

      const deduped = dedupeSlideRefSets(rawSlides);
      return {
        n: deck.name || undefined,
        tn: deduped.nodeTable,
        tl: deduped.layerTable,
        tc: deduped.connectionTable,
        s: deduped.slides,
      };
    });

    const activeDeckIndex = activePresentationDeckId
      ? presentationDecks.findIndex((deck) => deck.id === activePresentationDeckId)
      : -1;

    const dataToSave: DiagramJsonWithPresentations = {
      ...diagramToSave,
      presentations: {
        v: 2,
        ai: activeDeckIndex >= 0 ? activeDeckIndex : undefined,
        d: compactDecks,
      },
    };
    const formatted = JSON.stringify(dataToSave, null, 2);
    const fits = getUtf8ByteLength(formatted) <= IMPORT_MAX_JSON_BYTES;
    const jsonString = fits ? formatted : JSON.stringify(dataToSave);
    const suggestedName = `${targetTab.name.replace(/\s+/g, "-").toLowerCase()}.json`;

    if (!fits && getUtf8ByteLength(jsonString) > IMPORT_MAX_JSON_BYTES) {
      // Keep the tab open and the last good file intact, even on Save & Close.
      const warning = `This diagram exceeds the ${formatImportMaxJsonSizeMb()} import limit even without formatting. ` +
        "Reduce its size before saving. Download a raw backup anyway? DiagramWeaver cannot reopen it at this size.";
      if (window.confirm(warning)) downloadJson(jsonString, `${getFilenameStem(suggestedName)}.backup.json`);
      return false;
    }

    // Compare the exact saved revision, ignoring regenerated thumbnail images.
    const savedDataHash = JSON.stringify(targetTab.diagramData);
    const slideFingerprint = (state: typeof presentation) => JSON.stringify([
      stripPresentationImagesForHistory(state?.decks ?? []), state?.activeDeckId, state?.draftDiagram,
    ]);
    const savedSlides = slideFingerprint(presentation);
    const finishSave = (fileName: string, message: string) => {
      const latest = getTab(targetTabId);
      if (!latest) return false;
      const slidesChanged = savedSlides !== slideFingerprint(getPresentationForTab(targetTabId));
      if (latest.name === targetTab.name) updateTab(targetTabId, { name: getFilenameStem(fileName) });
      markTabAsSaved(targetTabId, savedDataHash, slidesChanged);
      if (slidesChanged || JSON.stringify(latest.diagramData) !== savedDataHash) {
        toast({ title: "Earlier version saved", description: "Your newer edits still need to be saved." });
        return false;
      }
      toast({ title: "Diagram Saved", description: message });
      return true;
    };

    if ("showSaveFilePicker" in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName,
          types: [
            {
              description: "JSON Files",
              accept: { "application/json": [".json"] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(jsonString);
        await writable.close();
        const fileName = "name" in handle ? String(handle.name) : suggestedName;
        return finishSave(fileName, "Your diagram has been saved successfully.");
      } catch (error: unknown) {
        if (
          error &&
          typeof error === "object" &&
          "name" in error &&
          (error as { name?: string }).name === "AbortError"
        )
          return false;
        // A fallback download cannot confirm a failed write to the chosen file.
        if (window.confirm("The file could not be saved. Download a separate copy? This tab will stay open.")) {
          downloadJson(jsonString, suggestedName);
        }
        return false;
      }
    }

    if (!downloadJson(jsonString, suggestedName)) {
      toast({ title: "Download cancelled", description: "Your changes are still unsaved." });
      return false;
    }
    // A browser may accept the click and subsequently block or cancel the download.
    if (!(await confirmDownload?.(suggestedName))) return false;
    return finishSave(suggestedName, "Your diagram download was confirmed.");
  };
}
