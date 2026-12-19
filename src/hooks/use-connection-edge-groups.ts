import { useMemo } from "react";
import { determineConnectionEdges, type Positionable } from "@/components/diagram/bezier-connection";
import { measureNodeDims, type PositionedGroup, type PositionedNode } from "@/components/editor/canvas-constants";
import type { DiagramConnectionData } from "@/lib/types";

export type EdgeGroupEntry = {
  conn: DiagramConnectionData;
  connIndex: number;
  isFrom: boolean;
  sortCoord: number;
};

interface ConnectionGeometry {
  connections: DiagramConnectionData[];
  nodesById: Record<string, PositionedNode>;
  zonesById: Record<string, PositionedGroup>;
  connectionKey?: (conn: DiagramConnectionData) => string;
  connectionAnimationStyles?: ReadonlyMap<string, { opacity: number; slideFadeOut?: boolean }>;
}

function endpoint(item: PositionedNode | PositionedGroup) {
  const size = "type" in item ? measureNodeDims(item as PositionedNode) : item;
  const position = {
    ...item,
    width: "width" in item ? item.width : size.width,
    height: "height" in item ? item.height : size.height,
  } as Positionable;
  return { position, size };
}

/** Anchor spacing includes connections in other stacking slots and outside the viewport. */
function buildEdgeGroups({ connections, nodesById, zonesById, connectionKey, connectionAnimationStyles }: ConnectionGeometry) {
  const connectionEdgeInfo = new Map<string, ReturnType<typeof determineConnectionEdges>>();
  const edgeGroups = new Map<string, EdgeGroupEntry[]>();

  function add(key: string, entry: EdgeGroupEntry) {
    const group = edgeGroups.get(key);
    if (group) group.push(entry);
    else edgeGroups.set(key, [entry]);
  }

  connections?.forEach((conn, connIndex) => {
    if (connectionKey && connectionAnimationStyles?.get(connectionKey(conn))?.slideFadeOut) return;
    const from = nodesById[conn.from] || zonesById[conn.from];
    const to = nodesById[conn.to] || zonesById[conn.to];
    if (!from || !to) return;

    const { position: a, size: aSize } = endpoint(from);
    const { position: b, size: bSize } = endpoint(to);
    const edges = determineConnectionEdges(a, b, conn, aSize.width, aSize.height, bSize.width, bSize.height);
    connectionEdgeInfo.set(`${conn.from}-${conn.to}-${connIndex}`, edges);

    add(`${conn.from}-${edges.fromEdge}`, {
      conn, connIndex, isFrom: true,
      sortCoord: edges.fromEdge === "left" || edges.fromEdge === "right"
        ? b.y + (b.height ?? bSize.height) / 2
        : b.x + (b.width ?? bSize.width) / 2,
    });
    add(`${conn.to}-${edges.toEdge}`, {
      conn, connIndex, isFrom: false,
      sortCoord: edges.toEdge === "left" || edges.toEdge === "right"
        ? a.y + (a.height ?? aSize.height) / 2
        : a.x + (a.width ?? aSize.width) / 2,
    });
  });

  for (const group of edgeGroups.values()) group.sort((a, b) => a.sortCoord - b.sortCoord);
  return { connectionEdgeInfo, edgeGroups };
}

/** Share one calculation per canvas. Frozen drags and fully culled diagrams can skip it entirely. */
export function useConnectionEdgeGroups({
  connections, nodesById, zonesById, connectionKey, connectionAnimationStyles,
}: ConnectionGeometry) {
  return useMemo(() => {
    let groups: ReturnType<typeof buildEdgeGroups> | undefined;
    return () => groups ??= buildEdgeGroups({
      connections, nodesById, zonesById, connectionKey, connectionAnimationStyles,
    });
  }, [connections, nodesById, zonesById, connectionKey, connectionAnimationStyles]);
}
