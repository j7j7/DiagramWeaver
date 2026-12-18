import type { PerTabPresentationData } from './presentation-storage';

const DB_NAME = 'DiagramWeaver';
const STORE = 'tabs';
const TABS = 'tabs';
const ACTIVE = 'activeTabId';
const DECKS = 'presentation:decks-by-tab';
const REVISION = 'workspace:revision';
const WRITE_ID = 'workspace:write-id';
const LS_TABS = 'dw:tabs';
const LS_ACTIVE = 'dw:activeTabId';

export interface StoredWorkspace {
  tabs: unknown[];
  activeTabId: string | null;
  presentations?: unknown;
  revision: number;
  writeId?: string;
}

export class WorkspaceConflict extends Error {}

// A page can disappear before its last transaction starts or confirms completion.
const RECOVERY_KEY = 'dw:pending-workspace';

export function loadPendingWorkspace(durable: StoredWorkspace | null): StoredWorkspace | null {
  try {
    const value = sessionStorage.getItem(RECOVERY_KEY);
    if (!value) return null;
    const pending = validateWorkspace(JSON.parse(value));
    const revision = durable?.revision ?? 0;
    if (pending.revision === revision) return pending;
    // The only other valid base is this window's own in-flight predecessor.
    if (pending.revision + 1 === revision && pending.writeId && pending.writeId === durable?.writeId) {
      return { ...pending, revision };
    }
    clearPendingWorkspace();
  } catch {
    // Unavailable session storage must never prevent a normal workspace read.
  }
  return null;
}

export function savePendingWorkspace(payload: StoredWorkspace): boolean {
  try {
    sessionStorage.setItem(RECOVERY_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearPendingWorkspace(): void {
  try {
    sessionStorage.removeItem(RECOVERY_KEY);
  } catch {
    // The durable workspace has already committed.
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  });
}

function validateWorkspace(value: StoredWorkspace): StoredWorkspace {
  if (!Array.isArray(value.tabs) || !value.tabs.length || !Number.isSafeInteger(value.revision)) {
    throw new Error('Invalid saved workspace');
  }
  return value;
}

// Read the revision and both halves of the workspace from the same snapshot.
export async function loadTabsFromIndexedDB(): Promise<StoredWorkspace | null> {
  const db = await openDb();
  try {
    const result = await new Promise<StoredWorkspace | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const tabs = store.get(TABS);
      const active = store.get(ACTIVE);
      const decks = store.get(DECKS);
      const revision = store.get(REVISION);
      const writeId = store.get(WRITE_ID);
      tx.onabort = () => reject(tx.error ?? new Error('Workspace read aborted'));
      tx.oncomplete = () => {
        if (tabs.result === undefined && revision.result === undefined && decks.result === undefined) {
          resolve(null);
          return;
        }
        resolve({
          tabs: tabs.result,
          activeTabId: active.result ?? null,
          presentations: decks.result,
          revision: revision.result ?? 0,
          writeId: writeId.result,
        });
      };
    });
    return result && validateWorkspace(result);
  } finally {
    db.close();
  }
}

type WorkspaceWrite = StoredWorkspace & { presentations: PerTabPresentationData; writeId: string };

export async function saveTabsToIndexedDB(payload: WorkspaceWrite): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const current = store.get(REVISION);
      let failure: unknown;
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Workspace write aborted'));
      tx.oncomplete = () => resolve();
      current.onsuccess = () => {
        try {
          if ((current.result ?? 0) !== payload.revision) throw new WorkspaceConflict();
          store.put(payload.tabs, TABS);
          store.put(payload.activeTabId, ACTIVE);
          store.put(payload.presentations, DECKS);
          store.put(payload.revision + 1, REVISION);
          store.put(payload.writeId, WRITE_ID);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    });
  } finally {
    db.close();
  }
}

export function loadTabsFromLocalStorage(): StoredWorkspace | null {
  const raw = localStorage.getItem(LS_TABS);
  if (raw === null) return null;
  const saved = JSON.parse(raw);
  // Older versions stored just the tab array and kept the active ID separately.
  return validateWorkspace(Array.isArray(saved)
    ? { tabs: saved, activeTabId: localStorage.getItem(LS_ACTIVE), revision: 0 }
    : saved);
}

export function clearTabsFromLocalStorage(): void {
  localStorage.removeItem(LS_TABS);
  localStorage.removeItem(LS_ACTIVE);
}

export async function saveTabsToLocalStorage(payload: WorkspaceWrite): Promise<void> {
  const write = () => {
    if ((loadTabsFromLocalStorage()?.revision ?? 0) !== payload.revision) throw new WorkspaceConflict();
    localStorage.setItem(LS_TABS, JSON.stringify({ ...payload, revision: payload.revision + 1 }));
  };
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request('DiagramWeaver:workspace', write);
  } else {
    write();
  }
}
