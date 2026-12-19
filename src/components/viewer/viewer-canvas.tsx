"use client";

import React, { useState, useMemo, useRef, useCallback, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { DiagramNode } from "../diagram/diagram-node";
import type { DiagramData } from "@/lib/types";
import { calculateLayout } from "../editor/canvas-layout-utils";
import { useCanvasTransform, type Transform } from "@/hooks/use-canvas-transform";
import { useConnectionEdgeGroups } from "@/hooks/use-connection-edge-groups";
import { CanvasConnections } from "../editor/canvas-connections";
import { CanvasConnectionText } from "../editor/canvas-connection-text";
import { GlobalPropertiesProvider } from "../diagram/global-properties-context";
import type { GlobalVariableContext } from "@/lib/builtin-global-variables";
import { type PositionedNode, type PositionedGroup } from "../editor/canvas-constants";
import { CanvasRulers } from "../editor/canvas-rulers";
import {
  computeConnectionSlots,
  buildBackgroundBorderStackContext,
  getInterleavedStackZIndices,
  getLinesBehindNodesStackZIndices,
  resolveCanvasNodeStackZIndex,
} from "@/lib/connection-order-utils";
import { cn } from "@/lib/utils";
import { CanvasDotGridOverlay } from "../editor/canvas-dot-grid-overlay";
import { buildHighlightAnimStaggerOrder } from "@/lib/highlight-anim";
import { useViewportRenderCull } from "@/hooks/use-viewport-render-cull";
import { intersectConnectionIndexSet } from "@/lib/viewport-culling";
import { getDownstreamAnimationChainNodes } from "@/lib/connection-animation";
import { MetadataPopup } from "../editor/metadata-popup";
import type { DiagramConnectionData } from "@/lib/types";
function connKey(conn: DiagramConnectionData): string {
  return (conn as any).id || `${conn.from}\u2192${conn.to}`;
}

export type ViewerSelectedItem =
  | (DiagramData["nodes"][number] & { itemType: "node" })
  | (DiagramData["connections"][number] & { itemType: "edge"; id: string });

interface ViewerCanvasProps {
  diagramData: DiagramData;
  showRulers?: boolean;
  onFitToView?: () => void;
  transform?: Transform;
  onTransformChange?: (transform: Transform) => void;
  selectedItemId?: string;
  selectedItem?: ViewerSelectedItem | null;
  onItemSelect?: (item: ViewerSelectedItem | null) => void;
  metadataPopupsEnabled?: boolean;
  /** When true, show animations. When false, hide all animations */
  animationConnectionsEnabled?: boolean;
  /** When true, connection lines render behind all nodes. When false, order-aware interleaving. Default from localStorage. */
  connectionsBehindNodesEnabled?: boolean;
  /** When true and a node is selected, only show animations from that node */
  showAnimationsForSelectedOnly?: boolean;
  /** When set, only show animations for connections from these source node IDs (chain). Same as editor. */
  animationFilterSourceIds?: Set<string>;
  /** When true, clicking nodes toggles their outbound animations */
  animationToggleOnClickEnabled?: boolean;
  /** Set of node IDs whose animations are disabled */
  animationDisabledSources?: Set<string>;
  /** Callback to update disabled animation sources */
  onAnimationDisabledSourcesChange?: (sources: Set<string>) => void;
  /** When true, clicking a node with a valid URL opens it in a new browser tab. */
  openNodeLinksOnClick?: boolean;
  /** Node transition styles for slide transitions */
  nodeTransitionStyles?: Map<string, {
    opacity: number;
    transition: string;
    transitionDelayMs?: number;
    transform?: string;
    transformOrigin?: string;
    visualColorMerge?: Record<string, unknown>;
    visualColorMergeTransition?: string;
    visualColorCrossfade?: { from: Record<string, unknown>; to: Record<string, unknown>; fadeOut?: boolean };
    visualColorCrossfadeTopOpacity?: number;
    visualColorCrossfadeTopTransition?: string;
    chartSlideStagger?: import("@/lib/chart-presentation-stagger").ChartSlideStagger;
    sectionSlideStagger?: import("@/lib/chart-presentation-stagger").ChartSlideStagger;
    timelineSlideStagger?: import("@/lib/chart-presentation-stagger").ChartSlideStagger;
    timelineRemoveStagger?: import("@/lib/chart-presentation-stagger").ChartSlideStagger;
    timelineRemovedCards?: ReadonlyArray<import("@/lib/timeline-layout").TimelineSlideRemovedCardPayload>;
    timelineRemovedGhostBase?: import("@/lib/types").DiagramNodeData;
    timelineEnterStaggerOrder?: readonly string[];
    chartLerpU?: number;
    chartLerpFromJson?: string;
    cardSizeLerpU?: number;
    cardSizeLerpFromWidth?: number;
    cardSizeLerpFromHeight?: number;
    cardSizeLerpFromCornerRadius?: number;
  }>;
  /** Connection transition styles for slide transitions */
  connectionTransitionStyles?: Map<string, {
    opacity: number;
    transition: string;
    transform?: string;
    transformOrigin?: string;
    transitionDelayMs?: number;
    slideEndpointOffset?: { fromDx: number; fromDy: number; toDx: number; toDy: number };
    slideWaypointOffsets?: Array<{ dx: number; dy: number }>;
  }>;
  /** Double-click on node with subDiagramId navigates to sub-diagram */
  onSubDiagramDoubleClick?: (node: import("@/lib/types").DiagramNodeData) => void;
  /** True when node has subDiagramId and the linked sub exists */
  getHasLinkedSubDiagram?: (node: import("@/lib/types").DiagramNodeData) => boolean;
  /** When true, skip the one-shot auto fit-to-view on mount (parent owns transform). */
  skipInitialFitToView?: boolean;
  /** Bump when the logical diagram revision changes (e.g. presentation slide index) so connections remount cleanly. */
  connectionRenderRevision?: string | number;
  /** When false, canvas background has no dot grid (e.g. presentation play mode). Default true. */
  showDotGrid?: boolean;
  /** When false, all items and connections render (export, tiny diagrams, etc.). */
  viewportCullingEnabled?: boolean;
  /**
   * When set (e.g. `0` for PNG), freeze connection animation markers as static SVG
   * instead of SMIL — required for html-to-image rasterization.
   */
  exportAnimationTimeSeconds?: number | null;
  /** Built-in `%day%`, `%slide%`, etc. and expression evaluation context. */
  globalVariableContext?: GlobalVariableContext;
}

export function ViewerCanvas({ diagramData, showRulers = false, onFitToView, transform: externalTransform, onTransformChange, selectedItemId, selectedItem, onItemSelect, metadataPopupsEnabled = true, animationConnectionsEnabled = true, connectionsBehindNodesEnabled: connectionsBehindNodesProp, showAnimationsForSelectedOnly = false, animationFilterSourceIds, animationToggleOnClickEnabled = false, animationDisabledSources = new Set(), onAnimationDisabledSourcesChange, openNodeLinksOnClick = false, nodeTransitionStyles = new Map(), connectionTransitionStyles, onSubDiagramDoubleClick, getHasLinkedSubDiagram, skipInitialFitToView = false, connectionRenderRevision, showDotGrid = true, viewportCullingEnabled = true, exportAnimationTimeSeconds = null, globalVariableContext }: ViewerCanvasProps) {
  const [connectionsBehindNodesEnabled, setConnectionsBehindNodesEnabled] = useState(false);
  useEffect(() => {
    if (connectionsBehindNodesProp !== undefined) {
      setConnectionsBehindNodesEnabled(connectionsBehindNodesProp);
    } else if (typeof window !== "undefined") {
      const saved = localStorage.getItem("dw:connectionsBehindNodes:enabled");
      if (saved !== null) setConnectionsBehindNodesEnabled(saved !== "false");
    }
  }, [connectionsBehindNodesProp]);
  // Calculate layout for all nodes and zones
  const { processedNodes, processedZones, width, height } = useMemo(() => {
    return calculateLayout(diagramData);
  }, [diagramData]);

  // Create lookup maps
  const nodesById = useMemo(() => {
    return processedNodes.reduce((acc, node) => {
      acc[node.id] = node;
      return acc;
    }, {} as Record<string, PositionedNode>);
  }, [processedNodes]);
  
  const zonesById = useMemo(() => {
    return processedZones.reduce((acc, zone) => {
      acc[zone.id] = zone;
      return acc;
    }, {} as Record<string, PositionedGroup>);
  }, [processedZones]);

  const getConnectionEdgeGroups = useConnectionEdgeGroups({
    connections: diagramData.connections,
    nodesById,
    zonesById,
    connectionKey: connKey,
    connectionAnimationStyles: connectionTransitionStyles,
  });

  const highlightAnimStagger = useMemo(
    () => buildHighlightAnimStaggerOrder(nodesById),
    [nodesById]
  );

  const connectionSlots = useMemo(
    () => computeConnectionSlots(diagramData, processedNodes, processedZones),
    [diagramData, processedNodes, processedZones]
  );

  const backgroundBorderStack = useMemo(
    () =>
      buildBackgroundBorderStackContext(connectionSlots.sortedItemIds, (id) => nodesById[id]?.type),
    [connectionSlots.sortedItemIds, nodesById]
  );

  const linesBehindNodesConnectionZ = getLinesBehindNodesStackZIndices(0, {
    leadingBackgroundBorderCount: backgroundBorderStack.leadingBackgroundBorderCount,
  });

  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasDimensions, setCanvasDimensions] = useState({ width: 0, height: 0 });
  const [metadataPopupRect, setMetadataPopupRect] = useState<{
    top: number;
    left: number;
    right: number;
    width: number;
    height: number;
    bottom: number;
  } | null>(null);
  const [isClient, setIsClient] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; transform: Transform } | null>(null);
  const rightClickPanningRef = useRef(false);
  const rightClickDidPanRef = useRef(false);
  const hasFittedToViewRef = useRef(false);

  // Canvas transform (pan/zoom)
  const { transform: internalTransform, transformRef, setTransform: setInternalTransform, handleFitToView } = useCanvasTransform({
    externalTransform,
    onTransformChange,
    canvasRef,
    wheelZoomDisabled: !isClient, // The canvas mounts after the loading placeholder.
    processedNodes,
    processedZones,
  });

  const transform = externalTransform || internalTransform;
  const setTransform = onTransformChange || setInternalTransform;

  const forceViewportIncludeItemIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedItemId) ids.add(selectedItemId);
    if (selectedItem?.itemType === "edge") {
      ids.add(selectedItem.from);
      ids.add(selectedItem.to);
    }
    return ids;
  }, [selectedItemId, selectedItem]);

  const viewportRenderCull = useViewportRenderCull({
    nodesById,
    zonesById,
    connections: diagramData.connections ?? [],
    transform,
    viewportWidth: canvasDimensions.width,
    viewportHeight: canvasDimensions.height,
    enabled: viewportCullingEnabled,
    forceIncludeItemIds: forceViewportIncludeItemIds,
  });

  const shouldRenderCanvasItem = useCallback(
    (itemId: string) =>
      !viewportRenderCull.enabled || viewportRenderCull.visibleItemIds.has(itemId),
    [viewportRenderCull.enabled, viewportRenderCull.visibleItemIds],
  );

  const culledConnectionIndices = viewportRenderCull.enabled
    ? viewportRenderCull.visibleConnectionIndices
    : null;

  // Measure selected item rect for metadata popup (anchored to object)
  useLayoutEffect(() => {
    if (!metadataPopupsEnabled || !selectedItemId || !selectedItem) {
      setMetadataPopupRect(null);
      return;
    }
    const metaData = selectedItem && "metaData" in selectedItem ? selectedItem.metaData : undefined;
    if (!metaData || Object.keys(metaData).length === 0) {
      setMetadataPopupRect(null);
      return;
    }
    const container = canvasRef.current;
    if (!container) {
      setMetadataPopupRect(null);
      return;
    }
    const isEdge = selectedItem?.itemType === "edge";
    const selector = isEdge ? `[data-connection-id="${selectedItemId}"]` : `[data-node-id="${selectedItemId}"]`;
    const el = container.querySelector(selector);
    if (!el) {
      setMetadataPopupRect(null);
      return;
    }
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      setMetadataPopupRect({
        top: rect.top,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
        bottom: rect.bottom,
      });
    };
    measure();
    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [metadataPopupsEnabled, selectedItemId, selectedItem, transform.x, transform.y, transform.k]);

  // Expose fitToView to parent
  useEffect(() => {
    if (onFitToView) {
      (window as any).__viewerFitToView = handleFitToView;
    }
    return () => {
      delete (window as any).__viewerFitToView;
    };
  }, [handleFitToView, onFitToView]);

  // Handle mouse drag for panning (left or right button on empty canvas background)
  const isViewerBackgroundPanTarget = useCallback((target: EventTarget | null) => {
    if (!(target instanceof HTMLElement)) return false;
    const bgEl = target.closest?.("[data-viewer-background]");
    return bgEl === target;
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0 && e.button !== 2) return;
    if (!isViewerBackgroundPanTarget(e.target)) return;
    if (e.button === 0) {
      onItemSelect?.(null);
    }
    if (e.button === 2) {
      e.preventDefault();
      rightClickPanningRef.current = true;
      rightClickDidPanRef.current = false;
    }
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      transform: { ...transform },
    };
    e.preventDefault();
  }, [transform, onItemSelect, isViewerBackgroundPanTarget]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging || !dragStartRef.current) return;
    if (rightClickPanningRef.current) {
      rightClickDidPanRef.current = true;
    }

    const deltaX = e.clientX - dragStartRef.current.x;
    const deltaY = e.clientY - dragStartRef.current.y;

    setTransform({
      x: dragStartRef.current.transform.x + deltaX,
      y: dragStartRef.current.transform.y + deltaY,
      k: dragStartRef.current.transform.k,
    });
  }, [isDragging, setTransform]);

  const handleMouseUp = useCallback(() => {
    if (rightClickPanningRef.current) {
      rightClickPanningRef.current = false;
    }
    setIsDragging(false);
    dragStartRef.current = null;
  }, []);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (isViewerBackgroundPanTarget(e.target) || rightClickDidPanRef.current) {
        e.preventDefault();
        rightClickDidPanRef.current = false;
      }
    },
    [isViewerBackgroundPanTarget]
  );

  // Handle zoom in/out
  const handleZoomIn = useCallback(() => {
    const newK = Math.min(transform.k * 1.2, 2.5);
    setTransform({ ...transform, k: newK });
  }, [transform, setTransform]);

  const handleZoomOut = useCallback(() => {
    const newK = Math.max(transform.k / 1.2, 0.1);
    setTransform({ ...transform, k: newK });
  }, [transform, setTransform]);

  // Update canvas dimensions on resize
  useEffect(() => {
    if (!isClient || !canvasRef.current) return;

    const updateDimensions = () => {
      if (canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        setCanvasDimensions({ width: rect.width, height: rect.height });
      }
    };

    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    return () => window.removeEventListener('resize', updateDimensions);
  }, [isClient]);

  // Auto fit to view on first load
  useEffect(() => {
    if (
      skipInitialFitToView ||
      !isClient ||
      !canvasRef.current ||
      hasFittedToViewRef.current ||
      (processedNodes.length === 0 && processedZones.length === 0) ||
      canvasDimensions.width === 0 ||
      canvasDimensions.height === 0
    ) {
      return;
    }

    // Wait a bit for the canvas to fully render
    const timeoutId = setTimeout(() => {
      if (handleFitToView && !hasFittedToViewRef.current) {
        handleFitToView();
        hasFittedToViewRef.current = true;
      }
    }, 100);

    return () => clearTimeout(timeoutId);
  }, [
    skipInitialFitToView,
    isClient,
    canvasDimensions,
    processedNodes.length,
    processedZones.length,
    handleFitToView,
  ]);

  // Client-side rendering
  useEffect(() => {
    setIsClient(true);
  }, []);

  // Handle node hover (for tooltips)
  const handleNodeHover = useCallback((id: string, _itemType: 'node' | 'zone', isHovered: boolean) => {
    // Tooltips are handled by DiagramNode component via Popover
    // No state needed here for viewer mode
  }, []);

  // Handle zone hover (for tooltips)
  const handleZoneHover = useCallback((id: string, _itemType: 'node' | 'zone', isHovered: boolean) => {
    // Tooltips are handled by DiagramZone component via Popover
    // No state needed here for viewer mode
  }, []);

  const handleNodeClick = useCallback(
    (_e: React.MouseEvent, node: import("@/lib/types").DiagramNodeData) => {
      // When animation mode is on: select = enable animations for this node's chain, deselect = stop.
      if (animationToggleOnClickEnabled && onAnimationDisabledSourcesChange && diagramData?.connections) {
        const chainNodes = getDownstreamAnimationChainNodes(node.id, diagramData.connections);
        const newDisabledSources = new Set(animationDisabledSources);
        chainNodes.forEach((id) => newDisabledSources.delete(id));
        onAnimationDisabledSourcesChange(newDisabledSources);
      }

      onItemSelect?.({ ...node, itemType: "node" } as ViewerSelectedItem);
    },
    [onItemSelect, animationToggleOnClickEnabled, animationDisabledSources, onAnimationDisabledSourcesChange, diagramData]
  );

  const handleSubDiagramDoubleClick = useCallback(
    (node: import("@/lib/types").DiagramNodeData) => {
      onSubDiagramDoubleClick?.(node);
    },
    [onSubDiagramDoubleClick]
  );

  const handleViewerItemSelect = useCallback(
    (item: ViewerSelectedItem | null) => {
      onItemSelect?.(item);
    },
    [onItemSelect]
  );

  const handleZoneClick = useCallback(() => {
    // Zones removed from flat diagram
  }, []);

  // Expose zoom controls to parent (must be before any conditional returns)
  useEffect(() => {
    (window as any).__viewerZoomIn = handleZoomIn;
    (window as any).__viewerZoomOut = handleZoomOut;
    (window as any).__viewerFitToView = handleFitToView;
    return () => {
      delete (window as any).__viewerZoomIn;
      delete (window as any).__viewerZoomOut;
      delete (window as any).__viewerFitToView;
    };
  }, [handleZoomIn, handleZoomOut, handleFitToView]);

  if (!isClient) {
    return (
      <div className="flex items-center justify-center h-full w-full">
        <div className="text-muted-foreground">Loading diagram...</div>
      </div>
    );
  }

  const customCanvasBg = diagramData.canvasBackgroundColor?.trim();
  const useCustomCanvasBg = Boolean(customCanvasBg);

  return (
    <>
      {metadataPopupRect &&
        selectedItem &&
        "metaData" in selectedItem &&
        selectedItem.metaData &&
        Object.keys(selectedItem.metaData).length > 0 &&
        createPortal(
          <MetadataPopup
            anchorRect={metadataPopupRect}
            metaData={selectedItem.metaData}
          />,
          document.body
        )}
    <div
      ref={canvasRef}
      id="canvas-container"
      className={cn("relative w-full h-full overflow-hidden", !useCustomCanvasBg && "bg-background")}
      style={{
        cursor: isDragging ? 'grabbing' : 'grab',
        ...(useCustomCanvasBg ? { backgroundColor: customCanvasBg } : {}),
      }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onContextMenu={handleContextMenu}
    >
      {/* Rulers */}
      {showRulers && (
        <CanvasRulers
          transform={transform}
          canvasWidth={canvasDimensions.width}
          canvasHeight={canvasDimensions.height}
        />
      )}

      <CanvasDotGridOverlay transform={transform} visible={showDotGrid} />

        {/* Canvas content */}
      <GlobalPropertiesProvider
        globalProperties={diagramData.globalProperties}
        variableContext={globalVariableContext}
      >
      <div
        data-diagram-layer
        className="absolute"
        data-viewer-background
        style={{
          width: `${width}px`,
          height: `${height}px`,
          zIndex: 1,
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.k})`,
          transformOrigin: '0 0',
          cursor: 'grab',
        }}
      >
        {/* Zones removed - diagram is flat (nodes only) */}

        {connectionsBehindNodesEnabled ? (
          <>
            <CanvasConnections
              key="conn-all"
              getConnectionEdgeGroups={getConnectionEdgeGroups}
              width={width}
              height={height}
              diagramData={diagramData}
              nodesById={nodesById}
              zonesById={zonesById}
              selectedItemId={selectedItemId}
              onItemSelect={handleViewerItemSelect}
              closeContextMenu={() => {}}
              onConnectionDelete={undefined}
              stackZIndex={linesBehindNodesConnectionZ.connectionZIndex}
              exportAnimationTimeSeconds={exportAnimationTimeSeconds}
              animationConnectionsEnabled={animationConnectionsEnabled}
              animationFilterSourceIds={animationFilterSourceIds}
              animationDisabledSources={animationDisabledSources}
              connectionAnimationStyles={connectionTransitionStyles}
              connectionKey={connKey}
              isReadOnly
              connectionRenderRevision={connectionRenderRevision}
              transform={transform}
              viewportWidthPx={canvasDimensions.width}
              viewportHeightPx={canvasDimensions.height}
              connectionIndices={culledConnectionIndices ?? undefined}
            />
            <CanvasConnectionText
              key="conn-text-all"
              width={width}
              height={height}
              diagramData={diagramData}
              nodesById={nodesById}
              zonesById={zonesById}
              processedZones={processedZones}
              stackZIndex={linesBehindNodesConnectionZ.connectionTextZIndex}
              connectionIndices={culledConnectionIndices ?? undefined}
              connectionAnimationStyles={connectionTransitionStyles}
              connectionKey={connKey}
            />
            {connectionSlots.sortedItemIds.map((itemId, i) => {
              if (!shouldRenderCanvasItem(itemId)) return null;
              const node = nodesById[itemId];
              const zone = zonesById[itemId];
              const nodeZIndex = resolveCanvasNodeStackZIndex({
                sortedItemIds: connectionSlots.sortedItemIds,
                itemIndex: i,
                itemId,
                backgroundBorderStack,
                connectionsBehindNodesEnabled: true,
              });
              const nodeEl = node ? (
                <DiagramNode
                  key={node.id}
                  node={node}
                  stackZIndex={nodeZIndex}
                  isSelected={selectedItemId === node.id}
                  isMultiSelected={false}
                  isReadOnly={true}
                  onHoverChange={handleNodeHover}
                  onClick={handleNodeClick}
                  onSubDiagramDoubleClick={onSubDiagramDoubleClick ? handleSubDiagramDoubleClick : undefined}
                  hasLinkedSubDiagram={getHasLinkedSubDiagram?.(node) ?? Boolean(node.subDiagramId)}
                  showUrlHandleWhenReadOnly={openNodeLinksOnClick}
                  animationStyle={nodeTransitionStyles.get(node.id)}
                  highlightAnimStaggerIndex={highlightAnimStagger.indexById.get(node.id)}
                  highlightAnimStaggerCount={highlightAnimStagger.count}
                  transformRef={transformRef}
                  canvasRef={canvasRef}
                  diagramNodesForMindmap={diagramData.nodes}
                />
              ) : null;
              return nodeEl;
            })}
          </>
        ) : (
          <>
            {connectionSlots.sortedItemIds.flatMap((itemId, i) => {
              const slotConnections = connectionSlots.connectionsBySlot.get(i);
              const connIndices = intersectConnectionIndexSet(
                slotConnections,
                culledConnectionIndices,
              );
              const node = nodesById[itemId];
              const zone = zonesById[itemId];
              const {
                connectionZIndex: connZIndex,
                connectionTextZIndex: connTextZIndex,
              } = getInterleavedStackZIndices(i);
              const nodeZIndex = resolveCanvasNodeStackZIndex({
                sortedItemIds: connectionSlots.sortedItemIds,
                itemIndex: i,
                itemId,
                backgroundBorderStack,
                connectionsBehindNodesEnabled: false,
              });
              const nodeEl =
                node && shouldRenderCanvasItem(itemId) ? (
                <DiagramNode
                  key={node.id}
                  node={node}
                  stackZIndex={nodeZIndex}
                  isSelected={selectedItemId === node.id}
                  isMultiSelected={false}
                  isReadOnly={true}
                  onHoverChange={handleNodeHover}
                  onClick={handleNodeClick}
                  onSubDiagramDoubleClick={onSubDiagramDoubleClick ? handleSubDiagramDoubleClick : undefined}
                  hasLinkedSubDiagram={getHasLinkedSubDiagram?.(node) ?? Boolean(node.subDiagramId)}
                  showUrlHandleWhenReadOnly={openNodeLinksOnClick}
                  animationStyle={nodeTransitionStyles.get(node.id)}
                  highlightAnimStaggerIndex={highlightAnimStagger.indexById.get(node.id)}
                  highlightAnimStaggerCount={highlightAnimStagger.count}
                  transformRef={transformRef}
                  canvasRef={canvasRef}
                  diagramNodesForMindmap={diagramData.nodes}
                />
                ) : null;
                if (!connIndices && !nodeEl) return [];
                return [
                  connIndices ? (
                  <CanvasConnections
                    key={`conn-slot-${i}`}
                    getConnectionEdgeGroups={getConnectionEdgeGroups}
                    width={width}
                    height={height}
                    diagramData={diagramData}
                    nodesById={nodesById}
                    zonesById={zonesById}
                    selectedItemId={selectedItemId}
                    onItemSelect={handleViewerItemSelect}
                    closeContextMenu={() => {}}
                    onConnectionDelete={undefined}
                    connectionIndices={connIndices}
                    stackZIndex={connZIndex}
                    exportAnimationTimeSeconds={exportAnimationTimeSeconds}
                    animationConnectionsEnabled={animationConnectionsEnabled}
                    animationFilterSourceIds={animationFilterSourceIds}
                    animationDisabledSources={animationDisabledSources}
                    connectionAnimationStyles={connectionTransitionStyles}
                    connectionKey={connKey}
                    isReadOnly
                    connectionRenderRevision={connectionRenderRevision}
                    transform={transform}
                    viewportWidthPx={canvasDimensions.width}
                    viewportHeightPx={canvasDimensions.height}
                  />
                ) : null,
                connIndices ? (
                  <CanvasConnectionText
                    key={`conn-text-slot-${i}`}
                    width={width}
                    height={height}
                    diagramData={diagramData}
                    nodesById={nodesById}
                    zonesById={zonesById}
                    processedZones={processedZones}
                    connectionIndices={connIndices}
                    stackZIndex={connTextZIndex}
                    connectionAnimationStyles={connectionTransitionStyles}
                    connectionKey={connKey}
                  />
                ) : null,
                nodeEl,
              ].filter(Boolean);
            })}
            {(() => {
              const n = connectionSlots.sortedItemIds.length;
              const lastSlot = connectionSlots.connectionsBySlot.get(n);
              const lastConnIndices = intersectConnectionIndexSet(
                lastSlot,
                culledConnectionIndices,
              );
              if (!lastConnIndices?.size) return null;
              const lastStack = getInterleavedStackZIndices(n);
              return (
                <>
                  <CanvasConnections
                    key="conn-slot-last"
                    getConnectionEdgeGroups={getConnectionEdgeGroups}
                    width={width}
                    height={height}
                    diagramData={diagramData}
                    nodesById={nodesById}
                    zonesById={zonesById}
                    selectedItemId={selectedItemId}
                    onItemSelect={handleViewerItemSelect}
                    closeContextMenu={() => {}}
                    onConnectionDelete={undefined}
                    connectionIndices={lastConnIndices}
                    stackZIndex={lastStack.connectionZIndex}
                    exportAnimationTimeSeconds={exportAnimationTimeSeconds}
                    animationConnectionsEnabled={animationConnectionsEnabled}
                    animationFilterSourceIds={animationFilterSourceIds}
                    animationDisabledSources={animationDisabledSources}
                    connectionAnimationStyles={connectionTransitionStyles}
                    connectionKey={connKey}
                    isReadOnly
                    connectionRenderRevision={connectionRenderRevision}
                    transform={transform}
                    viewportWidthPx={canvasDimensions.width}
                    viewportHeightPx={canvasDimensions.height}
                  />
                  <CanvasConnectionText
                    key="conn-text-slot-last"
                    width={width}
                    height={height}
                    diagramData={diagramData}
                    nodesById={nodesById}
                    zonesById={zonesById}
                    processedZones={processedZones}
                    connectionIndices={lastConnIndices}
                    stackZIndex={lastStack.connectionTextZIndex}
                    connectionAnimationStyles={connectionTransitionStyles}
                    connectionKey={connKey}
                  />
                </>
              );
            })()}
          </>
        )}
      </div>
      </GlobalPropertiesProvider>
    </div>
    </>
  );
}

// Export zoom control functions
export function useViewerControls() {
  return {
    zoomIn: () => {
      if ((window as any).__viewerZoomIn) {
        (window as any).__viewerZoomIn();
      }
    },
    zoomOut: () => {
      if ((window as any).__viewerZoomOut) {
        (window as any).__viewerZoomOut();
      }
    },
    fitToView: () => {
      if ((window as any).__viewerFitToView) {
        (window as any).__viewerFitToView();
      }
    },
  };
}
