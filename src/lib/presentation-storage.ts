import type { PresentationDeck } from '@/lib/types';
import { PresentationDeckListSchema } from '@/lib/schemas';
import { migratePresentationDeckToUnifiedSlides } from '@/lib/presentation-primary-slide';

export type PerTabPresentationData = Record<string, {
  decks: PresentationDeck[];
  activeDeckId: string | null;
  activeSlideId?: string | null;
}>;

async function readLegacyPresentations(): Promise<unknown> {
  const storeName = 'presentation-decks';
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('DiagramWeaverPresentations', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
  });
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get('decks-by-tab');
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? new Error('Presentation read aborted'));
    });
  } finally {
    db.close();
  }
}

// An empty map is authoritative. Only consult older stores when the key is absent.
// Migration is committed by the next version-checked workspace save.
export async function loadPresentationsByTab(stored?: unknown): Promise<PerTabPresentationData | null> {
  let raw = stored;
  if (raw === undefined && typeof indexedDB !== 'undefined') raw = await readLegacyPresentations();
  if (raw === undefined) {
    const saved = localStorage.getItem('dw:presentation:decks-by-tab');
    if (saved === null) return null;
    raw = JSON.parse(saved);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid saved presentations');
  const result: PerTabPresentationData = {};
  for (const [tabId, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid saved presentation');
    const { decks, activeDeckId, activeSlideId } = entry;
    const parsed = PresentationDeckListSchema.parse(decks);
    if (parsed.length) {
      result[tabId] = {
        decks: parsed.map(migratePresentationDeckToUnifiedSlides),
        activeDeckId: typeof activeDeckId === 'string' ? activeDeckId : null,
        activeSlideId: typeof activeSlideId === 'string' ? activeSlideId : null,
      };
    }
  }
  return Object.keys(result).length ? result : null;
}
