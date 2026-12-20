import type { UserDefinedObject } from '@/lib/types';
import { USER_DEFINED_OBJECTS_STORAGE_KEY, saveUserDefinedObjectsLibrary } from '@/lib/user-defined-objects';

type Library = Record<string, UserDefinedObject>;

export interface LibraryChange {
  id: string;
  before?: UserDefinedObject;
  after?: UserDefinedObject;
}

// A failed read must never turn the next write into a replacement with an empty library.
export function readCurrentLibrary(): Library {
  const raw = localStorage.getItem(USER_DEFINED_OBJECTS_STORAGE_KEY);
  if (raw === null) return {};
  const stored = JSON.parse(raw);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    throw new Error('Invalid object library');
  }
  return stored;
}

/** Apply only the affected IDs, checking the version the user actually edited. */
export async function commitLibraryChanges(changes: LibraryChange[], stillCurrent?: () => boolean) {
  const commit = () => {
    if (stillCurrent && !stillCurrent()) return { status: 'stale' } as const;
    const current = readCurrentLibrary();
    let next = current;
    let conflict = false;
    for (const { id, before, after } of changes) {
      const stored = JSON.stringify(current[id]);
      if (stored === JSON.stringify(after)) continue;
      if (stored !== JSON.stringify(before)) {
        // A stale definition in an import must not block other independent additions.
        conflict = true;
        continue;
      }
      if (next === current) next = { ...current };
      if (after) next[id] = after;
      else delete next[id];
    }
    if (next !== current && !saveUserDefinedObjectsLibrary(next)) throw new Error('Object library write failed');
    return { status: conflict ? 'conflict' : 'saved', library: next } as const;
  };
  // Without Web Locks, still read, check and write synchronously in one turn.
  return navigator.locks ? navigator.locks.request(USER_DEFINED_OBJECTS_STORAGE_KEY, commit) : commit();
}
