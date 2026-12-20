"use client";
import { useState, useMemo, useCallback, useEffect, useRef, useLayoutEffect } from 'react';
import type { DiagramData } from '@/lib/types';
import type { SelectedItem } from '@/components/editor/diagram-editor-types';
import { ensureConnectionIds } from '@/lib/connection-order-utils';
import {
  WorkspaceConflict,
  loadPendingWorkspace,
  savePendingWorkspace,
  clearPendingWorkspace,
  loadTabsFromIndexedDB,
  saveTabsToIndexedDB,
  saveTabsToLocalStorage,
  loadTabsFromLocalStorage,
  clearTabsFromLocalStorage,
} from '@/lib/tab-storage';
import type { PerTabPresentationData } from '@/lib/presentation-storage';
import { enrichDiagramResourceMetadata } from '@/lib/resource-catalog';

/** Reserved label for the interactive tutorial diagram tab (only one such tab exists). */
export const TUTORIAL_TAB_NAME = 'tutorial';

export interface TabState {
  id: string;
  name: string;
  diagramData: DiagramData;
  history: string[];
  historyIndex: number;
  selectedItem: SelectedItem | null;
  selectedItemIds: Set<string>;
  isConnectMode: boolean;
  jsonPanelOpen: boolean;
  canvasTransform: { x: number; y: number; k: number };
  savedDataHash?: string; // Track if tab has unsaved changes
  /** Embedded presentation slides/decks differ from last file save (e.g. edits in presentation mode). */
  hasUnsavedPresentations?: boolean;
  /** When true, this tab is the dedicated interactive tutorial canvas (name should be `TUTORIAL_TAB_NAME`). */
  isTutorialTab?: boolean;
  /** When set, this tab edits a user-defined object; save updates the library and closes the tab. */
  userDefinedObjectEdit?: {
    objectId: string;
    returnTabId: string;
    sourceCreatedAt?: number;
    sourceUpdatedAt?: number;
  };
}

interface UseDiagramTabsOptions {
  isClient: boolean;
  onToast: (message: { title: string; description: string }) => void;
}

type StoredTab = TabState & { historyRef?: { history: string[]; index: number } };

async function restoreTab(stored: StoredTab, enrich: boolean): Promise<TabState> {
  if (!stored?.id || !Array.isArray(stored.diagramData?.nodes)) throw new Error('Invalid saved tab');
  const { historyRef, ...tab } = stored;
  const original = tab.diagramData;
  const normalized = { ...original, connections: ensureConnectionIds(original.connections || []) };
  const diagramData = enrich ? await enrichDiagramResourceMetadata(normalized) : normalized;
  const current = JSON.stringify(diagramData);
  // IDs and catalog metadata can change during restore. Only advance a clean
  // tab's saved baseline. An unsaved edit must still trigger Save & Close.
  const clean = tab.savedDataHash == null || tab.savedDataHash === JSON.stringify(original);
  const stack = historyRef?.history?.length && diagramData === normalized
    ? historyRef
    : { history: [current], index: 0 };
  return {
    ...tab,
    diagramData,
    selectedItemIds: new Set(tab.selectedItemIds || []),
    savedDataHash: clean ? current : tab.savedDataHash,
    history: stack.history,
    historyIndex: stack.index,
    hasUnsavedPresentations: tab.hasUnsavedPresentations === true,
    isTutorialTab: tab.isTutorialTab === true,
  };
}

export function useDiagramTabs({ isClient, onToast }: UseDiagramTabsOptions) {
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const historyRefs = useRef<Record<string, { history: string[]; index: number }>>({});
  const [storedPresentations, setStoredPresentations] = useState<unknown>();
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const revision = useRef(0);
  const migrateLocal = useRef(false);
  const paused = useRef(false);
  const interacted = useRef(false);
  const writeQueue = useRef(Promise.resolve());
  const onLoadError = useCallback((error: unknown) => {
    paused.current = true;
    console.warn('Workspace recovery failed', error);
    setStorageWarning('Could not restore the workspace. Autosave is paused. Save any changes to files before reloading.');
  }, []);
  const focusTutorialAfterEnsureRef = useRef(false);

  const createNewTab = useCallback(
    (name: string, diagramData?: DiagramData, opts?: { isTutorialTab?: boolean }): TabState => {
      const rawDiagram = diagramData || { nodes: [], connections: [], groupings: [] };
      const initialDiagram = { ...rawDiagram, connections: ensureConnectionIds(rawDiagram.connections || []) };
      const initialHistory = [JSON.stringify(initialDiagram)];
      const tabId = `tab-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      historyRefs.current[tabId] = { history: initialHistory, index: 0 };

      return {
        id: tabId,
        name,
        diagramData: initialDiagram,
        history: initialHistory,
        historyIndex: 0,
        selectedItem: null,
        selectedItemIds: new Set(),
        isConnectMode: false,
        jsonPanelOpen: false,
        canvasTransform: { x: 0, y: 0, k: 1 },
        savedDataHash: initialHistory[0],
        hasUnsavedPresentations: false,
        isTutorialTab: opts?.isTutorialTab === true,
      };
    },
    [],
  );

  useEffect(() => {
    if (!isClient) return;
    // Restoring a workspace also generates thumbnails and syncs history. Those
    // effects alone must not advance the revision in a second, untouched window.
    const controller = new AbortController();
    const markInteracted = () => {
      interacted.current = true;
      controller.abort();
    };
    for (const event of ['pointerdown', 'keydown', 'click', 'input', 'wheel', 'drop', 'paste', 'mobileDrop']) {
      window.addEventListener(event, markInteracted, { capture: true, passive: true, signal: controller.signal });
    }
    let cancelled = false;
    async function load() {
      try {
        const hasDb = typeof indexedDB !== 'undefined';
        const current = hasDb ? await loadTabsFromIndexedDB() : null;
        if (cancelled) return;
        const durable = current ?? loadTabsFromLocalStorage();
        const pending = loadPendingWorkspace(durable);
        const saved = pending ?? durable;
        if (pending) interacted.current = true; // Commit recovered edits even without new input.
        if (saved) {
          const restored = await Promise.all(saved.tabs.map(tab => restoreTab(tab as StoredTab, hasDb)));
          if (cancelled) return;
          for (const tab of restored) {
            historyRefs.current[tab.id] = { history: tab.history, index: tab.historyIndex };
          }
          migrateLocal.current = hasDb && !current;
          revision.current = migrateLocal.current ? 0 : saved.revision;
          setStoredPresentations(saved.presentations);
          setTabs(restored);
          setActiveTabId(restored.find(t => t.id === saved.activeTabId)?.id ?? restored[0].id);
          setIsLoaded(true);
          return;
        }
      } catch (error) {
        if (cancelled) return;
        onLoadError(error);
        setStoredPresentations({});
      }
      const tab = createNewTab('Diagram 1');
      setTabs([tab]);
      setActiveTabId(tab.id);
      setIsLoaded(true);
    }
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isClient, createNewTab, onLoadError]);

  // Serialize overlapping commits from this window. Other windows must still
  // match the revision read at startup or returned by the last successful save.
  const pendingSave = useRef<{ flush: () => void; backup: () => void } | null>(null);
  const inFlight = useRef<{ request: typeof pendingSave.current; writeId: string } | null>(null);
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') pendingSave.current?.flush();
    };
    const backup = () => {
      if (interacted.current && !paused.current) pendingSave.current?.backup();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!interacted.current || !pendingSave.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', backup);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', backup);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, []);

  const scheduleWorkspaceSave = useCallback((presentations: PerTabPresentationData) => {
    if (!isLoaded || !tabs.length) return;
    if (revision.current > 0 && !interacted.current) return;
    const rows = () => tabs.map(tab => ({
      ...tab, selectedItemIds: Array.from(tab.selectedItemIds), historyRef: historyRefs.current[tab.id],
    }));
    const withoutHistory = (items: ReturnType<typeof rows>) =>
      items.map(({ history, historyRef, historyIndex, ...rest }) => rest);
    const commit = async () => {
      if (paused.current) return;
      const save = typeof indexedDB === 'undefined' ? saveTabsToLocalStorage : saveTabsToIndexedDB;
      const writeId = crypto.getRandomValues(new Uint32Array(4)).join('-');
      inFlight.current = { request, writeId };
      const payload = { tabs: rows(), activeTabId, presentations, revision: revision.current, writeId };
      try {
        await save(payload);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
        await save({ ...payload, tabs: withoutHistory(payload.tabs) });
      }
      revision.current++;
      if (pendingSave.current === request) {
        pendingSave.current = null;
        clearPendingWorkspace();
      }
      setStorageWarning(null);
      setStoredPresentations(undefined);
      if (migrateLocal.current) {
        migrateLocal.current = false;
        clearTabsFromLocalStorage();
      }
    };
    const onWriteError = (error: unknown) => {
      if (error instanceof WorkspaceConflict) {
        paused.current = true;
        setStorageWarning('Another window saved a newer workspace. Autosave is paused here. Save changes to files before reloading.');
      } else {
        console.warn('Could not save workspace', error);
        setStorageWarning('Autosave failed. Save diagrams to files before closing or reloading.');
      }
    };
    let queued = false;
    const request = {
      flush: () => {
        if (queued || paused.current) return;
        queued = true;
        writeQueue.current = writeQueue.current.then(commit).catch(onWriteError).finally(() => {
          inFlight.current = null;
        });
      },
      backup: () => {
        // Store only one copy of undo history. Fall back to just the document if space is tight.
        const items = rows();
        // Only a different request can be the predecessor of these edits.
        const writeId = inFlight.current?.request === request ? undefined : inFlight.current?.writeId;
        const payload = { activeTabId, presentations, revision: revision.current, writeId };
        const withHistory = items.map(({ history, historyIndex, ...rest }) => rest);
        if (!savePendingWorkspace({ ...payload, tabs: withHistory })) {
          savePendingWorkspace({ ...payload, tabs: withoutHistory(items) });
        }
      },
    };
    pendingSave.current = request;
    const timer = setTimeout(request.flush, 400);
    return () => clearTimeout(timer);
  }, [tabs, activeTabId, isLoaded]);

  const createTab = useCallback(
    (options?: {
      name?: string;
      diagramData?: DiagramData;
      isTutorialTab?: boolean;
      userDefinedObjectEdit?: TabState['userDefinedObjectEdit'];
      /** When true, do not show the "New Tab" toast (e.g. fallback tab after tutorial completes). */
      silent?: boolean;
    }): string => {
      const tabNumber = tabs.length + 1;
      const tabName = options?.name || `Diagram ${tabNumber}`;
      const newTab: TabState = {
        ...createNewTab(tabName, options?.diagramData, { isTutorialTab: options?.isTutorialTab }),
        userDefinedObjectEdit: options?.userDefinedObjectEdit,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
      if (!options?.silent) {
        onToast({ title: 'New Tab', description: `${newTab.name} created.` });
      }
      return newTab.id;
    },
    [tabs.length, onToast, createNewTab],
  );

  const getTutorialTabId = useCallback((): string | null => {
    return tabs.find((t) => t.isTutorialTab)?.id ?? null;
  }, [tabs]);

  const ensureTutorialTab = useCallback(() => {
    focusTutorialAfterEnsureRef.current = true;
    setTabs((prev) => {
      const marked = prev.filter((t) => t.isTutorialTab);
      if (marked.length === 1) {
        return prev;
      }
      if (marked.length > 1) {
        const keep = marked[0];
        for (const t of marked.slice(1)) {
          delete historyRefs.current[t.id];
        }
        return prev.filter((t) => !t.isTutorialTab || t.id === keep.id);
      }
      const newTab = createNewTab(TUTORIAL_TAB_NAME, undefined, { isTutorialTab: true });
      return [...prev, newTab];
    });
  }, [createNewTab]);

  useLayoutEffect(() => {
    if (!focusTutorialAfterEnsureRef.current) return;
    const id = tabs.find((t) => t.isTutorialTab)?.id;
    if (id) {
      setActiveTabId(id);
      focusTutorialAfterEnsureRef.current = false;
    }
  }, [tabs]);

  const switchTab = useCallback((tabId: string) => {
    if (tabs.some(t => t.id === tabId)) {
      setActiveTabId(tabId);
    }
  }, [tabs]);

  const closeTab = useCallback(async (tabId: string, force: boolean = false): Promise<void> => {
    delete historyRefs.current[tabId];
    
    setTabs(prev => {
      const remainingTabs = prev.filter(t => t.id !== tabId);
      
      // If closing the last tab, prevent closing (keep at least one tab)
      if (remainingTabs.length === 0) {
        return prev;
      }
      
      // Switch to another tab if this was active
      if (activeTabId === tabId && remainingTabs.length > 0) {
        setActiveTabId(remainingTabs[remainingTabs.length - 1].id);
      }
      
      return remainingTabs;
    });
  }, [activeTabId]);

  const updateActiveTab = useCallback((updates: Partial<TabState>) => {
    if (!activeTabId) return;
    
    setTabs(prev => prev.map(tab => {
      if (tab.id === activeTabId) {
        const updated = { ...tab, ...updates };
        return updated;
      }
      return tab;
    }));

    // Keep historyRefs in sync without clobbering a fresher stack from historyRef
    // when only historyIndex is updated (stale `tabs` closure used to wipe entries).
    if (updates.history || updates.historyIndex !== undefined) {
      const existing = historyRefs.current[activeTabId];
      historyRefs.current[activeTabId] = {
        history: updates.history ?? existing?.history ?? [],
        index:
          updates.historyIndex !== undefined
            ? updates.historyIndex
            : (existing?.index ?? 0),
      };
    }
  }, [activeTabId]);

  const getActiveTab = useCallback((): TabState | null => {
    return tabs.find(t => t.id === activeTabId) || null;
  }, [tabs, activeTabId]);

  const getTab = useCallback((tabId: string): TabState | null => {
    return tabs.find(t => t.id === tabId) || null;
  }, [tabs]);

  const updateTab = useCallback((tabId: string, updates: Partial<TabState> | ((tab: TabState) => Partial<TabState>)) => {
    setTabs(prev => prev.map(tab => tab.id === tabId
      ? { ...tab, ...(typeof updates === 'function' ? updates(tab) : updates) }
      : tab));
  }, []);

  const reorderTabs = useCallback((orderedTabIds: string[]) => {
    setTabs(prev => {
      const byId = new Map(prev.map(t => [t.id, t]));
      const reordered: TabState[] = [];
      for (const id of orderedTabIds) {
        const tab = byId.get(id);
        if (tab) reordered.push(tab);
      }
      const idsInOrder = new Set(orderedTabIds);
      const appended = prev.filter(t => !idsInOrder.has(t.id));
      return reordered.length > 0 ? [...reordered, ...appended] : prev;
    });
  }, []);

  const markTabAsSaved = useCallback((id: string, savedDataHash: string, slidesChanged: boolean) => {
    setTabs(prev => prev.map(tab => tab.id === id
      ? { ...tab, savedDataHash, hasUnsavedPresentations: slidesChanged }
      : tab));
  }, []);

  const getHistoryRef = useCallback((tabId: string) => historyRefs.current[tabId], []);
  const setHistoryRef = useCallback((tabId: string, ref: { history: string[]; index: number }) => {
    historyRefs.current[tabId] = ref;
  }, []);

  const fingerprints = useRef(new WeakMap<DiagramData, string>());
  const tabSummaries = useMemo(() => tabs.map((t) => {
    let fingerprint = fingerprints.current.get(t.diagramData);
    if (fingerprint === undefined) {
      fingerprint = JSON.stringify(t.diagramData);
      fingerprints.current.set(t.diagramData, fingerprint);
    }
    return {
      id: t.id,
      name: t.name,
      isModified: t.savedDataHash !== fingerprint || t.hasUnsavedPresentations === true,
      isTutorialTab: t.isTutorialTab === true,
    };
  }), [tabs]);

  return {
    tabs: tabSummaries,
    scheduleWorkspaceSave,
    storageWarning,
    storedPresentations,
    onLoadError,
    activeTabId,
    isLoaded,
    activeTab: getActiveTab(),
    createTab,
    ensureTutorialTab,
    getTutorialTabId,
    switchTab,
    closeTab,
    updateActiveTab,
    updateTab,
    getTab,
    reorderTabs,
    markTabAsSaved,
    getHistoryRef,
    setHistoryRef,
  };
}

