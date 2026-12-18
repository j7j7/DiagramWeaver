"use client";

import { useEffect, useEffectEvent, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { DiagramData, PresentationDeck } from "@/lib/types";
import { loadPresentationsByTab } from "@/lib/presentation-storage";
import { collapsePresentationDecksToOne } from "@/lib/presentation-deck-merge";

type TabPresentationState = Record<
  string,
  {
    decks: PresentationDeck[];
    activeDeckId: string | null;
    activeSlideId: string | null;
    selectedSlideIds: string[];
    masterDiagram: DiagramData | null;
    draftDiagram: DiagramData | null;
  }
>;

export interface UsePresentationStorageHydrationParams {
  isLoaded: boolean;
  tabs: ReadonlyArray<{ id: string }>;
  presentationStorageHydrated: boolean;
  storedPresentations?: unknown;
  setPresentationStorageHydrated: Dispatch<SetStateAction<boolean>>;
  activeTabId: string | null;
  presentationStateByTabRef: MutableRefObject<TabPresentationState>;
  setPresentationDecks: Dispatch<SetStateAction<PresentationDeck[]>>;
  setActivePresentationDeckId: Dispatch<SetStateAction<string | null>>;
  setActivePresentationSlideId: Dispatch<SetStateAction<string | null>>;
  onLoadError?: (error: unknown) => void;
}

/**
 * IndexedDB load of per-tab presentation decks once the tab store is ready.
 */
export function usePresentationStorageHydration({
  isLoaded,
  tabs,
  presentationStorageHydrated,
  storedPresentations,
  setPresentationStorageHydrated,
  activeTabId,
  presentationStateByTabRef,
  setPresentationDecks,
  setActivePresentationDeckId,
  setActivePresentationSlideId,
  onLoadError,
}: UsePresentationStorageHydrationParams) {
  const [failedTabs, setFailedTabs] = useState<ReadonlySet<string>>(new Set());
  const currentTabIds = useEffectEvent(() => tabs.map(tab => tab.id));
  // Storage returns all tabs. Resolve the active one when the read completes.
  const currentTabId = useEffectEvent(() => activeTabId);

  useEffect(() => {
    if (!isLoaded || presentationStorageHydrated) return;

    let cancelled = false;
    const restoringIds = currentTabIds();

    loadPresentationsByTab(storedPresentations)
      .then(({ byTab, failedTabIds }) => {
        if (cancelled) return;
        if (failedTabIds.length) {
          setFailedTabs(new Set(failedTabIds));
          onLoadError?.(new Error("Invalid saved slides in " + failedTabIds.length + " tab(s)"));
        }

        const id = currentTabId();
        for (const [tabId, entry] of Object.entries(byTab)) {
          const collapsed = collapsePresentationDecksToOne(entry.decks, entry.activeDeckId);
          const existing = presentationStateByTabRef.current[tabId];
          const deckForTab = collapsed.decks.find((d) => d.id === collapsed.activeDeckId) ?? collapsed.decks[0];
          const primaryId = deckForTab?.slides[0]?.id ?? null;
          const loadedSlideId = entry.activeSlideId ?? (tabId === id ? primaryId : existing?.activeSlideId ?? primaryId);
          presentationStateByTabRef.current[tabId] = {
            decks: collapsed.decks,
            activeDeckId: collapsed.activeDeckId,
            activeSlideId: loadedSlideId,
            selectedSlideIds: existing?.selectedSlideIds ?? [],
            masterDiagram: existing?.masterDiagram ?? null,
            draftDiagram: existing?.draftDiagram ?? null,
          };
        }

        if (id && byTab[id]) {
          const restored = presentationStateByTabRef.current[id];
          setPresentationDecks(restored.decks);
          setActivePresentationDeckId(restored.activeDeckId);
          setActivePresentationSlideId(restored.activeSlideId);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFailedTabs(new Set(restoringIds));
        onLoadError?.(error);
      })
      .finally(() => {
        if (!cancelled) {
          setPresentationStorageHydrated(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isLoaded,
    presentationStorageHydrated,
    storedPresentations,
    onLoadError,
    presentationStateByTabRef,
    setPresentationDecks,
    setActivePresentationDeckId,
    setActivePresentationSlideId,
    setPresentationStorageHydrated,
  ]);
  return failedTabs;
}
