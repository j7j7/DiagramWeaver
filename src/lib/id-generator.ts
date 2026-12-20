import type { DiagramData } from '@/lib/types';

/** All id strings that must not be reused (nodes, zones, groupings, connection ids). */
export function collectOccupiedDiagramIds(data: DiagramData, extraOccupiedIds?: Iterable<string>): Set<string> {
  const occupied = new Set<string>();
  for (const n of data.nodes) occupied.add(n.id);
  for (const z of data.zones || []) occupied.add(z.id);
  for (const g of data.groupings || []) occupied.add(g.id);
  for (const c of data.connections || []) {
    if (c.id) occupied.add(c.id);
  }
  if (extraOccupiedIds) {
    for (const id of extraOccupiedIds) occupied.add(id);
  }
  return occupied;
}

function normalizeBase(baseId: string): string {
  return baseId.replace(/[^a-zA-Z0-9-]/g, '-').toLowerCase();
}

function nextFreeNumber(base: string, last: number, occupied: Set<string>): number {
  let next = last + 1;
  while (occupied.has(`${base}-${next}`)) next++;
  return next;
}

// Higher legacy timestamp IDs block exact matches but don't set the starting number.
const MAX_SEQUENCE_SEED = 999;

/** Allocate IDs in insertion order, reserving each result for the rest of this batch. */
export function createSequentialIdAllocator(
  existingData: DiagramData,
  extraOccupiedIds?: Iterable<string>,
): (baseId: string) => string {
  const occupied = collectOccupiedDiagramIds(existingData, extraOccupiedIds);
  const lastByBase = new Map<string, number>();
  for (const id of occupied) {
    const suffix = /-(\d+)$/.exec(id);
    if (!suffix) continue;
    const number = Number(suffix[1]);
    if (number < 1 || number > MAX_SEQUENCE_SEED) continue;
    const base = id.slice(0, suffix.index);
    if (number > (lastByBase.get(base) ?? 0)) lastByBase.set(base, number);
  }

  return (baseId) => {
    const base = normalizeBase(baseId);
    const number = nextFreeNumber(base, lastByBase.get(base) ?? 0, occupied);
    lastByBase.set(base, number);
    const id = `${base}-${number}`;
    occupied.add(id);
    return id;
  };
}

/** A single insertion only needs to inspect ids matching its normalized base. */
export function generateSequentialId(
  baseId: string,
  existingData: DiagramData,
  extraOccupiedIds?: Iterable<string>
): string {
  const base = normalizeBase(baseId);
  const occupied = collectOccupiedDiagramIds(existingData, extraOccupiedIds);
  const pattern = new RegExp(`^${base}-(\\d+)$`);
  let last = 0;
  for (const id of occupied) {
    const match = pattern.exec(id);
    if (!match) continue;
    const number = Number(match[1]);
    if (number > last && number <= MAX_SEQUENCE_SEED) last = number;
  }
  return `${base}-${nextFreeNumber(base, last, occupied)}`;
}

/**
 * Generates sequential ID for groups
 * @param subType - 'group' or 'zone'
 * @param existingData - Current diagram data to check for existing IDs
 * @param extraOccupiedIds - Additional ids already reserved in this operation
 * @returns Sequential group ID (e.g., "group-1", "zone-1", etc.)
 */
export function generateGroupId(
  subType: 'group' | 'zone' = 'group',
  existingData: DiagramData,
  extraOccupiedIds?: Iterable<string>
): string {
  return generateSequentialId(subType, existingData, extraOccupiedIds);
}
