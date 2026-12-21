import { useCallback, useRef, useState } from 'react';
import {
  paletteDragPreviewEnd,
  paletteDragPreviewMove,
  paletteDragPreviewStart,
} from '@/lib/palette-drag-preview';

const DRAG_THRESHOLD_PX = 10;
const DOUBLE_TAP_MS = 400;
const EDITOR_CANVAS_SELECTOR = '[data-testid="editor-canvas"]';

function emitMobilePaletteDropIfOverCanvas(opts: {
  touchClientX: number;
  touchClientY: number;
  item: unknown;
}): boolean {
  const canvas =
    typeof document !== "undefined" ? (document.querySelector(EDITOR_CANVAS_SELECTOR) as HTMLElement | null) : null;
  if (!canvas) return false;
  const canvasRect = canvas.getBoundingClientRect();
  const { touchClientX, touchClientY, item } = opts;
  if (
    touchClientX < canvasRect.left ||
    touchClientX > canvasRect.right ||
    touchClientY < canvasRect.top ||
    touchClientY > canvasRect.bottom
  ) {
    return false;
  }
  canvas.dispatchEvent(
    new CustomEvent("mobileDrop", {
      detail: {
        item,
        clientX: touchClientX,
        clientY: touchClientY,
        itemType: 'diagram_node',
      },
    }),
  );
  return true;
}

/**
 * Pointer-driven palette drag (desktop + touch). Drops via `mobileDrop` on the canvas —
 * no per-tile react-dnd registration, which keeps the sidebar light during canvas moves.
 */
export function usePalettePointerDrag<T extends object>(
  item: T,
  options?: { onTap?: () => void; onActivate?: () => void; allowVerticalScroll?: boolean },
) {
  const allowVerticalScroll = options?.allowVerticalScroll ?? false;
  const [isDragging, setIsDragging] = useState(false);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const dragPastThresholdRef = useRef(false);
  const touchRef = useRef(false);
  const lastTouchTapRef = useRef<number | null>(null);

  const resetVisual = useCallback((el: HTMLElement) => {
    el.style.opacity = '1';
    setIsDragging(false);
    startRef.current = null;
    dragPastThresholdRef.current = false;
    paletteDragPreviewEnd();
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    touchRef.current = e.pointerType === 'touch';
    if (!touchRef.current) lastTouchTapRef.current = null;
    // Let the browser take over a vertical touch gesture and send pointercancel.
    if (e.pointerType !== 'touch' || !allowVerticalScroll) e.preventDefault();
    startRef.current = { x: e.clientX, y: e.clientY };
    dragPastThresholdRef.current = false;
    setIsDragging(true);
    suppressClickRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    (e.currentTarget as HTMLElement).style.opacity = '0.5';
  }, [allowVerticalScroll]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!startRef.current) return;
    const el = e.currentTarget as HTMLElement;
    const dx = Math.abs(e.clientX - startRef.current.x);
    const dy = Math.abs(e.clientY - startRef.current.y);
    if (allowVerticalScroll && e.pointerType === 'touch' && !dragPastThresholdRef.current && dy >= dx) return;
    if (dx > DRAG_THRESHOLD_PX || dy > DRAG_THRESHOLD_PX) {
      e.preventDefault();
      if (!dragPastThresholdRef.current) {
        dragPastThresholdRef.current = true;
        el.style.opacity = '0.35';
        paletteDragPreviewStart(el, e.clientX, e.clientY);
      } else {
        paletteDragPreviewMove(e.clientX, e.clientY);
      }
    }
  }, [allowVerticalScroll]);

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const el = e.currentTarget as HTMLElement;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!startRef.current) {
        resetVisual(el);
        return;
      }
      const dx = Math.abs(e.clientX - startRef.current.x);
      const dy = Math.abs(e.clientY - startRef.current.y);
      const scrollableTouch = allowVerticalScroll && e.pointerType === 'touch';
      if (dx > DRAG_THRESHOLD_PX || dy > DRAG_THRESHOLD_PX || (scrollableTouch && dragPastThresholdRef.current)) {
        // The canvas extends behind the drawer. A swipe that ends on a tile
        // must not insert a hidden node, even if no pointercancel was sent.
        lastTouchTapRef.current = null;
        const overSidebar = scrollableTouch &&
          el.closest('aside')?.contains(document.elementFromPoint(e.clientX, e.clientY));
        if (!scrollableTouch || (dragPastThresholdRef.current && !overSidebar)) {
          emitMobilePaletteDropIfOverCanvas({
            touchClientX: e.clientX,
            touchClientY: e.clientY,
            item,
          });
        }
        suppressClickRef.current = true;
      }
      resetVisual(el);
    },
    [item, resetVisual, allowVerticalScroll],
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent) => {
      lastTouchTapRef.current = null;
      resetVisual(e.currentTarget as HTMLElement);
    },
    [resetVisual],
  );

  const callbacks = useRef(options);
  callbacks.current = options;

  const onClick = useCallback((e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    callbacks.current?.onTap?.();
    // WebKit may deliver two touch clicks with no dblclick. Count taps on
    // this tile and leave native double clicks to mouse and pen pointers.
    if (!touchRef.current || !callbacks.current?.onActivate) return;
    const now = e.timeStamp;
    if (lastTouchTapRef.current !== null && now - lastTouchTapRef.current <= DOUBLE_TAP_MS) {
      lastTouchTapRef.current = null;
      callbacks.current.onActivate();
    } else {
      lastTouchTapRef.current = now;
    }
  }, []);

  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    if (!callbacks.current?.onActivate) return;
    e.stopPropagation();
    if (!touchRef.current) callbacks.current.onActivate();
  }, []);

  return {
    isDragging,
    pointerHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onClick,
      onDoubleClick,
      style: { touchAction: allowVerticalScroll ? 'pan-y' : 'none' },
    },
  };
}
