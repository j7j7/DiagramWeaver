import { useState, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from "react";
import { nodeBoundingBoxForFit, type PositionedNode, type PositionedGroup } from "@/components/editor/canvas-constants";
import { getCanvasElementSizeForImageCapture } from "@/lib/presentation-viewport-fit";

const WHEEL_ZOOM_IDLE_MS = 180;

export interface Transform {
  x: number;
  y: number;
  k: number;
}

interface UseCanvasTransformOptions {
  externalTransform?: Transform;
  onTransformChange?: (transform: Transform) => void;
  canvasRef: React.RefObject<HTMLDivElement | null>;
  processedNodes: PositionedNode[];
  processedZones: PositionedGroup[];
  /** When true, wheel zoom is disabled (e.g. when search modal or overlay is open) */
  wheelZoomDisabled?: boolean;
  /** Scale multiplier per wheel delta unit. The editor zooms more gently than the viewer. */
  wheelZoomBase?: number;
  trackWheelZoom?: boolean;
}

export function useCanvasTransform({
  externalTransform,
  onTransformChange,
  canvasRef,
  processedNodes,
  processedZones,
  wheelZoomDisabled = false,
  wheelZoomBase = 0.995,
  trackWheelZoom = false,
}: UseCanvasTransformOptions) {
  const [internalTransform, setInternalTransform] = useState<Transform>({ x: 0, y: 0, k: 1 });
  // Stabilize transform reference: only produce a new object when x/y/k actually change.
  // Prevents downstream React.memo bailouts (DiagramNode, CanvasConnections) from being
  // invalidated every render due to a fresh externalTransform object identity.
  const _tx = externalTransform ? externalTransform.x : internalTransform.x;
  const _ty = externalTransform ? externalTransform.y : internalTransform.y;
  const _tk = externalTransform ? externalTransform.k : internalTransform.k;
  const transform = useMemo<Transform>(() => ({ x: _tx, y: _ty, k: _tk }), [_tx, _ty, _tk]);
  
  // The diagram layer applies the transform. Nodes only need it during pointer events.
  const transformRef = useRef(transform);
  useLayoutEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  const setTransform = useCallback((newTransform: Transform) => {
    if (onTransformChange) {
      onTransformChange(newTransform);
    } else {
      setInternalTransform(newTransform);
    }
  }, [onTransformChange]);

  const [isWheelZooming, setIsWheelZooming] = useState(false);

  // Use the latest committed transform without rebinding the listener on each frame.
  const zoomOnWheel = useEffectEvent((canvas: HTMLDivElement, event: WheelEvent) => {
    event.preventDefault();
    const k = Math.max(0.1, Math.min(transform.k * Math.pow(wheelZoomBase, event.deltaY), 2.5));
    if (k === transform.k) return false;

    // Preserve the existing viewport anchor, expressed in canvas coordinates.
    const rect = canvas.getBoundingClientRect();
    const cx = window.innerWidth / 2 + window.innerWidth * 0.1 - rect.left;
    const cy = window.innerHeight / 2 - rect.top;
    const anchorX = (cx - transform.x) / transform.k;
    const anchorY = (cy - transform.y) / transform.k;
    setTransform({ x: cx - anchorX * k, y: cy - anchorY * k, k });
    return trackWheelZoom;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || wheelZoomDisabled) return;
    let idleTimer: number | undefined;
    const onWheel = (event: WheelEvent) => {
      if (!zoomOnWheel(canvas, event)) return;
      if (idleTimer === undefined) setIsWheelZooming(true);
      else window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        idleTimer = undefined;
        setIsWheelZooming(false);
      }, WHEEL_ZOOM_IDLE_MS);
    };

    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      if (idleTimer !== undefined) {
        window.clearTimeout(idleTimer);
        setIsWheelZooming(false);
      }
    };
  }, [canvasRef, wheelZoomDisabled]);

  const handleFitToView = useCallback(() => {
    if (!canvasRef.current) return;

    const container = canvasRef.current;
    // Pan/zoom applies in the canvas host’s own coordinate system (same as pointer math:
    // clientX/Y − rect.left of this element). Use the host’s layout size — not the
    // intersection with the browser window — or scale/centering will be wrong.
    const { width: viewportWidth, height: viewportHeight } =
      getCanvasElementSizeForImageCapture(container);

    if (viewportWidth === 0 || viewportHeight === 0) {
      return; // Can't fit if viewport has no size
    }

    // Filter out items with invalid positions
    const validNodes = processedNodes.filter(n => 
      typeof n.x === 'number' && 
      typeof n.y === 'number' && 
      !isNaN(n.x) && 
      !isNaN(n.y) &&
      isFinite(n.x) &&
      isFinite(n.y)
    );

    const validZones = processedZones.filter(z => 
      typeof z.x === 'number' && 
      typeof z.y === 'number' && 
      typeof z.width === 'number' &&
      typeof z.height === 'number' &&
      !isNaN(z.x) && 
      !isNaN(z.y) &&
      !isNaN(z.width) &&
      !isNaN(z.height) &&
      isFinite(z.x) &&
      isFinite(z.y) &&
      isFinite(z.width) &&
      isFinite(z.height) &&
      z.width > 0 &&
      z.height > 0
    );

    // If no valid items, reset transform
    if (validNodes.length === 0 && validZones.length === 0) {
      setTransform({ x: 0, y: 0, k: 1 });
      return;
    }

    // Calculate bounds for nodes
    let nodeMinX = Infinity;
    let nodeMinY = Infinity;
    let nodeMaxX = -Infinity;
    let nodeMaxY = -Infinity;

    validNodes.forEach((n) => {
      const b = nodeBoundingBoxForFit(n);
      nodeMinX = Math.min(nodeMinX, b.minX);
      nodeMinY = Math.min(nodeMinY, b.minY);
      nodeMaxX = Math.max(nodeMaxX, b.maxX);
      nodeMaxY = Math.max(nodeMaxY, b.maxY);
    });

    // Calculate bounds for zones
    let zoneMinX = Infinity;
    let zoneMinY = Infinity;
    let zoneMaxX = -Infinity;
    let zoneMaxY = -Infinity;

    validZones.forEach(z => {
      const x = z.x!;
      const y = z.y!;
      const width = z.width!;
      const height = z.height!;

      zoneMinX = Math.min(zoneMinX, x);
      zoneMinY = Math.min(zoneMinY, y);
      zoneMaxX = Math.max(zoneMaxX, x + width);
      zoneMaxY = Math.max(zoneMaxY, y + height);
    });

    // Combine bounds from nodes and zones
    const minX = Math.min(
      validNodes.length > 0 ? nodeMinX : Infinity,
      validZones.length > 0 ? zoneMinX : Infinity
    );
    const minY = Math.min(
      validNodes.length > 0 ? nodeMinY : Infinity,
      validZones.length > 0 ? zoneMinY : Infinity
    );
    const maxX = Math.max(
      validNodes.length > 0 ? nodeMaxX : -Infinity,
      validZones.length > 0 ? zoneMaxX : -Infinity
    );
    const maxY = Math.max(
      validNodes.length > 0 ? nodeMaxY : -Infinity,
      validZones.length > 0 ? zoneMaxY : -Infinity
    );

    // Calculate content dimensions
    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;

    if (contentWidth <= 0 || contentHeight <= 0) {
      setTransform({ x: 0, y: 0, k: 1 });
      return;
    }

    // Add padding around content
    const padding = 50;
    
    // Calculate available space (viewport minus padding on both sides)
    const availableWidth = viewportWidth - (2 * padding);
    const availableHeight = viewportHeight - (2 * padding);

    // Calculate zoom to fit content in available space
    const scaleX = availableWidth / contentWidth;
    const scaleY = availableHeight / contentHeight;
    
    // Use the smaller scale to ensure both dimensions fit
    let k = Math.min(scaleX, scaleY);
    
    // Clamp zoom to reasonable bounds
    k = Math.max(0.1, Math.min(2.5, k));
    
    // Calculate the center of the content in canvas coordinates
    const contentCenterX = (minX + maxX) / 2;
    const contentCenterY = (minY + maxY) / 2;
    
    // Calculate the center of the viewport
    const viewportCenterX = viewportWidth / 2;
    const viewportCenterY = viewportHeight / 2;
    
    // Transform formula: viewport_point = canvas_point * k + offset
    // We want: contentCenter * k + offset = viewportCenter
    // So: offset = viewportCenter - contentCenter * k
    const x = viewportCenterX - (contentCenterX * k);
    const y = viewportCenterY - (contentCenterY * k);

    setTransform({ x, y, k });
  }, [processedNodes, processedZones, canvasRef, setTransform]);

  return {
    transform,
    transformRef,
    setTransform,
    isWheelZooming,
    handleFitToView,
  };
}

