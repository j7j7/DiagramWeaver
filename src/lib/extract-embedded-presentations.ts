import { buildBaseNodeMap, safeClone, type CompactDeckV2, type CompactSlideV2 } from '@/lib/diagram-editor/editor-support';
import type { DiagramConnectionData, DiagramData, DiagramDelta, PresentationDeck, Slide } from '@/lib/types';
import { ensureConnectionIds } from '@/lib/connection-order-utils';
import { DiagramConnectionDataSchema, PresentationDeckListSchema } from '@/lib/schemas';
import { createPresentationPrimarySlide, migratePresentationDecks } from '@/lib/presentation-primary-slide';
import { migratePresentationDeckToMaster } from '@/lib/presentation-slide-chain';

/** Placeholder used when compact JSON omits real PNG thumbnails — must be replaced by canvas capture in the editor. */
export const PRESENTATION_THUMBNAIL_PLACEHOLDER =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" fill="%2311141a"/><text x="160" y="90" text-anchor="middle" dominant-baseline="middle" fill="%23d1d5db" font-family="Arial, sans-serif" font-size="14">Slide</text></svg>';

/** True when the slide still uses a placeholder or non-PNG snapshot (e.g. after compact file load). */
export function slideNeedsPresentationThumbnailSnapshot(snapshotImage?: string | null): boolean {
  if (!snapshotImage) return true;
  return !snapshotImage.startsWith('data:image/png');
}

function resolveRefs<T>(
  context: string,
  inline: T[] | undefined,
  index: number | undefined,
  table: T[][] | undefined,
): T[] | undefined {
  if (index !== undefined) {
    if (inline !== undefined) throw new Error(`${context}: use either inline values or a table index.`);
    if (!Number.isInteger(index) || index < 0 || !Array.isArray(table) || !Array.isArray(table[index])) {
      throw new Error(`${context}: invalid table index ${JSON.stringify(index)} or missing row.`);
    }
    return table[index];
  }
  if (inline !== undefined && !Array.isArray(inline)) {
    throw new Error(`${context}: expected an array.`);
  }
  return inline;
}

function expandVisibleLayerIdsToLayers(
  visibleIds: string[],
  baseDiagram: DiagramData
): NonNullable<DiagramData['layers']>['layers'] {
  const visibleSet = new Set(visibleIds);
  const baseLayers = baseDiagram.layers?.layers || [];
  return baseLayers.map((layer) => ({
    ...safeClone(layer),
    visible: visibleSet.has(layer.id),
  }));
}

export interface ExtractedEmbeddedPresentations {
  decks: PresentationDeck[];
  activeDeckId: string | null;
}

/**
 * Hydrates `presentations` embedded in saved diagram JSON (v2 compact format or legacy full decks).
 * `baseDiagram` must match the diagram payload used when the file was saved (same nodes/layers for id expansion).
 */
export function extractEmbeddedPresentations(
  rawJson: unknown,
  baseDiagram: DiagramData
): ExtractedEmbeddedPresentations {
  if (!rawJson || typeof rawJson !== 'object') {
    return { decks: [], activeDeckId: null };
  }

  const raw = rawJson as {
    presentations?: {
      v?: number;
      ai?: number;
      d?: unknown;
      decks?: unknown;
      activeDeckId?: string | null;
    };
  };

  const compactRaw = raw.presentations;
  if (compactRaw?.v === 2 && Array.isArray(compactRaw.d)) {
    const now = Date.now();
    const baseNodeMap = buildBaseNodeMap(baseDiagram);
    const baseLayerIds = new Set(baseDiagram.layers?.layers.map(layer => layer.id));
    const hydratedDecks: PresentationDeck[] = (compactRaw.d as CompactDeckV2[]).map((rawDeck, deckIndex) => {
      const deck = (rawDeck && typeof rawDeck === 'object' ? rawDeck : {}) as CompactDeckV2;
      const slidesRaw = Array.isArray(deck.s) ? deck.s : [];
      const deckId = `deck-${now}-${deckIndex}`;
      /** Matches unified model ids so migratePresentationDeckToUnifiedSlides does not prepend a duplicate primary. */
      const primarySlideId = createPresentationPrimarySlide(deckId, { createdAt: now }).id;

      const slides: Slide[] = slidesRaw.map((rawSlide, slideIndex) => {
        const slide = (rawSlide && typeof rawSlide === 'object' ? rawSlide : {}) as CompactSlideV2;
        const opsRaw = Array.isArray(slide.d?.o) ? slide.d.o : [];
        const operations: DiagramDelta['operations'] = opsRaw
          .map((entry) => {
            if (!Array.isArray(entry) || entry.length < 2) return null;
            const [code, path, value] = entry;
            if (typeof path !== 'string') return null;
            let op: 'add' | 'remove' | 'replace' | null = null;
            if (code === 0) op = 'add';
            if (code === 1) op = 'remove';
            if (code === 2) op = 'replace';
            if (!op) return null;
            return value === undefined ? { op, path } : { op, path, value };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

        const context = `Invalid presentation deck ${deckIndex + 1}, slide ${slideIndex + 1}`;
        const refs = slide.r;
        if (refs !== undefined && (!refs || typeof refs !== 'object' || Array.isArray(refs))) {
          throw new Error(`${context}: expected a reference object.`);
        }
        const nodeIds = resolveRefs(`${context} node reference`, refs?.n, refs?.ni, deck.tn);
        if (nodeIds) {
          const nodes = nodeIds.map(id => {
            const node = baseNodeMap.get(id);
            if (!node) throw new Error(`${context}: unknown node ID ${JSON.stringify(id)}.`);
            return safeClone(node);
          });
          operations.push({ op: 'replace', path: '/nodes', value: nodes });
        }

        const layerIds = resolveRefs(`${context} layer reference`, refs?.l, refs?.li, deck.tl);
        if (layerIds) {
          for (const id of layerIds) {
            if (!baseLayerIds.has(id)) throw new Error(`${context}: unknown layer ID ${JSON.stringify(id)}.`);
          }
          operations.push({
            op: 'replace',
            path: '/layers/layers',
            value: expandVisibleLayerIdsToLayers(layerIds, baseDiagram),
          });
        }

        const connections = resolveRefs(`${context} connection reference`, refs?.c, refs?.ci, deck.tc);
        if (connections) {
          for (const [i, connection] of connections.entries()) {
            const result = DiagramConnectionDataSchema.safeParse(connection);
            if (!result.success) {
              throw new Error(`${context}: invalid connection ${i + 1}. ${result.error.message}`);
            }
          }
          operations.push({
            op: 'replace',
            path: '/connections',
            value: ensureConnectionIds(connections as DiagramConnectionData[]),
          });
        }

        const animationState = slide.a
          ? {
              enabled: slide.a.e === 0 ? false : true,
              filterSourceIds: Array.isArray(slide.a.f) && slide.a.f.length > 0 ? slide.a.f : undefined,
              disabledSourceIds: Array.isArray(slide.a.x) && slide.a.x.length > 0 ? slide.a.x : undefined,
            }
          : undefined;

        return {
          id: slideIndex === 0 ? primarySlideId : `slide-${now}-${deckIndex}-${slideIndex}`,
          title: slide.t || `Snapshot ${slideIndex + 1}`,
          description: typeof slide.description === 'string' ? slide.description : undefined,
          visibleLayerIds: Array.isArray(slide.visibleLayerIds) && slide.visibleLayerIds.every(id => typeof id === 'string')
            ? slide.visibleLayerIds : undefined,
          snapshotImage: PRESENTATION_THUMBNAIL_PLACEHOLDER,
          diagramDelta: {
            version: '1.0',
            operations,
            compressed: true,
          },
          animationState,
          autoZoomLevel: typeof slide.z === 'number' && Number.isFinite(slide.z) ? slide.z : undefined,
          viewPanX: typeof slide.px === 'number' && Number.isFinite(slide.px) ? slide.px : undefined,
          viewPanY: typeof slide.py === 'number' && Number.isFinite(slide.py) ? slide.py : undefined,
          createdAt: now,
        };
      });

      return {
        id: deckId,
        name: (deck.n && String(deck.n).trim()) || `Presentation ${deckIndex + 1}`,
        slides,
        createdAt: now,
        updatedAt: now,
      };
    });

    const activeDeckId =
      typeof compactRaw.ai === 'number' && compactRaw.ai >= 0
        ? (hydratedDecks[compactRaw.ai]?.id ?? hydratedDecks[0]?.id ?? null)
        : (hydratedDecks[0]?.id ?? null);

    const decksAfterUnified = migratePresentationDecks(hydratedDecks);
    return {
      decks: decksAfterUnified.map((d) => migratePresentationDeckToMaster(d, baseDiagram)),
      activeDeckId,
    };
  }

  const parsedDecks = PresentationDeckListSchema.safeParse(raw.presentations?.decks ?? []);
  if (!parsedDecks.success) {
    return { decks: [], activeDeckId: null };
  }

  const hydratedDecks: PresentationDeck[] = parsedDecks.data.map((deck) => ({
    ...deck,
    slides: deck.slides.map((slide) => ({
      ...slide,
      snapshotImage: slide.snapshotImage || PRESENTATION_THUMBNAIL_PLACEHOLDER,
    })),
  }));

  const activeDeckId = raw.presentations?.activeDeckId ?? hydratedDecks[0]?.id ?? null;
  const decksAfterUnified = migratePresentationDecks(hydratedDecks);
  return {
    decks: decksAfterUnified.map((d) => migratePresentationDeckToMaster(d, baseDiagram)),
    activeDeckId,
  };
}
