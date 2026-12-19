"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DiagramData } from "@/lib/types";
import type { TabState } from "@/hooks/use-diagram-tabs";
import type { SelectedItem } from "@/components/editor/diagram-editor-types";
import {
  parseEditorHistorySnapshot,
  serializeEditorHistorySnapshot,
  shouldUpgradeLegacyHistoryEntry,
  type EditorHistoryPresentationSlice,
  type ParsedEditorHistorySnapshot,
} from "@/lib/editor-history-snapshot";

export interface UseDiagramEditorHistoryParams {
  activeTabId: string | null;
  activeTab: TabState | undefined | null;
  diagramData: DiagramData;
  /** Active-tab presentation slice; omit/empty until hydrated so load does not invent undo steps. */
  presentation: EditorHistoryPresentationSlice | null;
  /** When false, only keep the current history slot warm — do not push presentation-driven entries. */
  presentationReady: boolean;
  isDragging: boolean;
  getHistoryRef: (tabId: string) => { history: string[]; index: number } | undefined;
  setHistoryRef: (tabId: string, ref: { history: string[]; index: number }) => void;
  updateActiveTab: (updates: Partial<TabState>) => void;
  setSelectedItem: (
    updater: SelectedItem | null | ((prev: SelectedItem | null) => SelectedItem | null),
  ) => void;
  /** Apply a full undo/redo snapshot (diagram + optional presentation). */
  onApplyHistorySnapshot: (snapshot: ParsedEditorHistorySnapshot) => void;
  /** Fired when a new history entry is pushed (not tip-sync / legacy upgrade). */
  onHistoryEntryCommitted?: () => void;
}

/**
 * Undo/redo stack for the active tab: debounced snapshots on diagram + presentation edits,
 * ref sync with `useDiagramTabs` history refs.
 */
export function useDiagramEditorHistory({
  activeTabId,
  activeTab,
  diagramData,
  presentation,
  presentationReady,
  isDragging,
  getHistoryRef,
  setHistoryRef,
  updateActiveTab,
  setSelectedItem,
  onApplyHistorySnapshot,
  onHistoryEntryCommitted,
}: UseDiagramEditorHistoryParams) {
  const history =
    activeTab?.history || [JSON.stringify({ nodes: [], connections: [], groupings: [] })];
  const historyIndex = activeTab?.historyIndex || 0;

  const historyRef = useRef(getHistoryRef(activeTabId || "") || { history: [] as string[], index: 0 });
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;
  const presentationReadyRef = useRef(presentationReady);
  presentationReadyRef.current = presentationReady;
  const diagramDataRef = useRef(diagramData);
  diagramDataRef.current = diagramData;
  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const onHistoryEntryCommittedRef = useRef(onHistoryEntryCommitted);
  onHistoryEntryCommittedRef.current = onHistoryEntryCommitted;
  const restoringIndexRef = useRef<number | null>(null);
  /** Structural slide operations have their own undo stack. */
  const pendingSlideChange = useRef<{ decks: EditorHistoryPresentationSlice['decks'] | undefined; branch: boolean } | null>(null);
  const [slideSync, setSlideSync] = useState<{ branch: boolean } | null>(null);
  const historyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncCurrentHistorySlot = useCallback((branch = false) => {
    const tabId = activeTabIdRef.current;
    if (!tabId || !activeTabRef.current) return;
    const jsonString = serializeEditorHistorySnapshot({
      diagram: diagramDataRef.current,
      presentation: presentationReadyRef.current ? presentationRef.current : null,
    });
    const { history: stack, index } = historyRef.current;
    if (!stack.length || (stack[index] === jsonString && (!branch || index === stack.length - 1))) return;
    const next = branch ? stack.slice(0, index + 1) : stack.slice();
    next[index] = jsonString;
    historyRef.current = { history: next, index };
    setHistoryRef(tabId, historyRef.current);
    updateActiveTab({ history: next, historyIndex: index });
  }, [setHistoryRef, updateActiveTab]);

  const beginApplyingHistory = useCallback((index: number) => {
    restoringIndexRef.current = index;
    pendingSlideChange.current = null;
    if (historyTimeoutRef.current) {
      clearTimeout(historyTimeoutRef.current);
      historyTimeoutRef.current = null;
    }
  }, []);

  // Only normalize the restored snapshot on the render that applies it.
  // Later edits must branch history, even if they arrive immediately.
  useEffect(() => {
    if (restoringIndexRef.current !== historyIndex) return;
    restoringIndexRef.current = null;
    syncCurrentHistorySlot();
  }, [historyIndex, syncCurrentHistorySlot]);

  const persistHistoryState = useCallback(
    (next: { history: string[]; index: number }) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      historyRef.current = next;
      setHistoryRef(tabId, next);
      updateActiveTab({ history: next.history, historyIndex: next.index });
    },
    [setHistoryRef, updateActiveTab],
  );

  // Only resync the mutable history ref when the active tab changes — never on every
  // activeTab field update (that raced with flush/undo and could restore a stale stack).
  useEffect(() => {
    if (!activeTabId) return;
    historyRef.current = getHistoryRef(activeTabId) || {
      history: activeTab?.history ?? [JSON.stringify({ nodes: [], connections: [], groupings: [] })],
      index: activeTab?.historyIndex ?? 0,
    };
  }, [activeTabId, getHistoryRef]); // eslint-disable-line react-hooks/exhaustive-deps -- intentional: tab switch only

  // Slide structure has its own undo stack. Sync only the corresponding
  // deck change, so the very next canvas edit always gets a separate step.
  const syncAfterSlideChange = useCallback((branch: boolean) => {
    pendingSlideChange.current = { decks: presentationRef.current?.decks, branch };
    if (historyTimeoutRef.current) clearTimeout(historyTimeoutRef.current);
  }, []);

  useLayoutEffect(() => {
    const pending = pendingSlideChange.current;
    if (!pending || pending.decks === presentation?.decks) return;
    pendingSlideChange.current = null;
    // Batch with the outgoing slide's viewport update in the same layout pass.
    setSlideSync({ branch: pending.branch });
  }, [presentation?.decks]);

  useEffect(() => {
    if (!slideSync) return;
    syncCurrentHistorySlot(slideSync.branch);
    setSlideSync(null);
  }, [slideSync, syncCurrentHistorySlot]);

  const commitSnapshotString = useCallback(
    (jsonString: string) => {
      const tabId = activeTabIdRef.current;
      if (!tabId || !activeTabRef.current) return false;

      const { history: stack, index } = historyRef.current;

      if (stack.length > 0 && stack[index] === jsonString) {
        return false;
      }

      if (
        stack.length > 0 &&
        shouldUpgradeLegacyHistoryEntry(stack[index] ?? "", jsonString)
      ) {
        const upgraded = stack.slice();
        upgraded[index] = jsonString;
        persistHistoryState({ history: upgraded, index });
        return false;
      }

      const currentHistory = stack.slice(0, index + 1);
      currentHistory.push(jsonString);

      if (currentHistory.length > 20) {
        currentHistory.shift();
      }

      persistHistoryState({
        history: currentHistory,
        index: currentHistory.length - 1,
      });
      onHistoryEntryCommittedRef.current?.();
      return true;
    },
    [persistHistoryState],
  );

  const updateHistory = useCallback(() => {
    if (isDraggingRef.current || pendingSlideChange.current) return;
    commitSnapshotString(serializeEditorHistorySnapshot({
      diagram: diagramDataRef.current,
      presentation: presentationReadyRef.current ? presentationRef.current : null,
    }));
  }, [commitSnapshotString]);

  const presentationHistoryKey = useMemo(() => {
    if (!presentationReady) return "";
    return serializeEditorHistorySnapshot({
      diagram: { nodes: [], connections: [], groupings: [] },
      presentation,
    });
  }, [presentationReady, presentation]);

  useEffect(() => {
    if (historyTimeoutRef.current) {
      clearTimeout(historyTimeoutRef.current);
    }

    if (isDragging) {
      return;
    }

    historyTimeoutRef.current = setTimeout(() => {
      updateHistory();
    }, 300);

    return () => {
      if (historyTimeoutRef.current) {
        clearTimeout(historyTimeoutRef.current);
      }
    };
  }, [diagramData, presentationHistoryKey, updateHistory, isDragging]);

  const undo = useCallback((): boolean => {
    if (!activeTabId) return false;
    const { history: currentHistory, index: currentIndex } = historyRef.current;

    if (currentIndex > 0) {
      const newIndex = currentIndex - 1;
      beginApplyingHistory(newIndex);
      persistHistoryState({ history: currentHistory, index: newIndex });
      const snapshot = parseEditorHistorySnapshot(currentHistory[newIndex]);
      onApplyHistorySnapshot(snapshot);
      setSelectedItem(null);
      return true;
    }
    return false;
  }, [activeTabId, beginApplyingHistory, persistHistoryState, setSelectedItem, onApplyHistorySnapshot]);

  const redo = useCallback((): boolean => {
    if (!activeTabId) return false;
    const { history: currentHistory, index: currentIndex } = historyRef.current;

    if (currentIndex < currentHistory.length - 1) {
      const newIndex = currentIndex + 1;
      beginApplyingHistory(newIndex);
      persistHistoryState({ history: currentHistory, index: newIndex });
      const snapshot = parseEditorHistorySnapshot(currentHistory[newIndex]);
      onApplyHistorySnapshot(snapshot);
      setSelectedItem(null);
      return true;
    }
    return false;
  }, [activeTabId, beginApplyingHistory, persistHistoryState, setSelectedItem, onApplyHistorySnapshot]);

  /** Jump to a specific history slot (keeps newer entries for redo). */
  const jumpToHistoryIndex = useCallback(
    (targetIndex: number): boolean => {
      if (!activeTabId) return false;
      const { history: currentHistory, index: currentIndex } = historyRef.current;
      if (targetIndex < 0 || targetIndex >= currentHistory.length) return false;
      if (targetIndex === currentIndex) return true;
      beginApplyingHistory(targetIndex);
      persistHistoryState({ history: currentHistory, index: targetIndex });
      const snapshot = parseEditorHistorySnapshot(currentHistory[targetIndex]);
      onApplyHistorySnapshot(snapshot);
      setSelectedItem(null);
      return true;
    },
    [activeTabId, beginApplyingHistory, persistHistoryState, setSelectedItem, onApplyHistorySnapshot],
  );

  return {
    history,
    historyIndex,
    updateHistory,
    syncAfterSlideChange,
    jumpToHistoryIndex,
    undo,
    redo,
  };
}
