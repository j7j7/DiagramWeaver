import { expect, test } from "@playwright/test";
import { createSequentialIdAllocator, generateGroupId, generateSequentialId } from "@/lib/id-generator";
import type { DiagramData, UserDefinedObject } from "@/lib/types";
import { instantiateUserDefinedObjectAt } from "@/lib/user-defined-objects";
import { computeViewportRenderCull, type ViewportRenderCullInput } from "@/lib/viewport-culling";

const type = "generic.object.rectangle";
const rectangle = (index: number) => ({
  id: `generic-object-rectangle-${index}`, type, x: index * 300, y: 100, width: 120, height: 80,
});

test("sequential IDs stay unique beyond ten thousand collisions", () => {
  const diagram = { nodes: Array.from({ length: 11_000 }, (_, i) => rectangle(i + 1)), connections: [] };
  expect(generateSequentialId(type, diagram)).toBe(rectangle(11_001).id);
  const allocate = createSequentialIdAllocator(diagram, [rectangle(11_002).id]);
  expect(allocate(type)).toBe(rectangle(11_001).id);
  expect(allocate(type)).toBe(rectangle(11_003).id);
});

test("batch and single insertion follow the same numbering, including normalized types and timestamp IDs", () => {
  const diagram: DiagramData = {
    nodes: [rectangle(13), rectangle(987654321)],
    zones: [{ id: "zone-17", type: "zone", children: [] }],
    groupings: [{ id: "group-0007", type: "grouping", memberIds: [] }],
    connections: [{ from: "a", to: "b", id: rectangle(999).id }],
  };
  const occupied = [rectangle(1000).id, rectangle(1002).id];
  const allocate = createSequentialIdAllocator(diagram, occupied.values());
  for (const base of [type, "group", "zone", "Generic.Object.Rectangle", "group", "other.type"]) {
    const id = generateSequentialId(base, diagram, occupied);
    expect(allocate(base)).toBe(id);
    occupied.push(id);
  }
  expect(occupied.slice(2)).toEqual([rectangle(1001).id, "group-8", "zone-18", rectangle(1003).id, "group-9", "other-type-1"]);
  expect(generateGroupId("group", diagram, occupied)).toBe("group-10");
});

test("dropping a large template indexes the destination once and remaps group membership and connections", () => {
  let idReads = 0;
  const destination: DiagramData = {
    nodes: [{ ...rectangle(1), get id() { idReads++; return rectangle(1).id; } }],
    connections: [], groupings: [{ id: "group-2", type: "grouping", memberIds: [] }],
  };
  const nodes = Array.from({ length: 500 }, (_, i) => rectangle(i));
  const object: UserDefinedObject = {
    id: "sample", name: "Sample", createdAt: 1, updatedAt: 1, iconSvg: "",
    template: {
      nodes, width: 150000, height: 80,
      connections: [{ from: nodes[0].id, to: nodes[499].id }],
      groupings: [0, 250].map(start => ({
        type: "grouping", id: `g${start}`, memberIds: nodes.slice(start, start + 250).map(n => n.id),
      })),
    },
  };
  const result = instantiateUserDefinedObjectAt(object, { x: 0, y: 0 }, destination);
  expect(idReads).toBe(1);
  expect(result.nodes.slice(1).map(n => n.id)).toEqual(nodes.map((_, i) => rectangle(i + 2).id));
  expect(result.connections[0]).toMatchObject({ from: rectangle(2).id, to: rectangle(501).id });
  for (const [i, group] of result.groupings!.slice(1).entries()) {
    expect(group.id).toBe(`group-${i + 3}`);
    const members = result.nodes.filter(n => n.groupId === group.id);
    expect(members).toHaveLength(250);
    expect(members.map(n => n.id)).toEqual(group.memberIds);
  }
  expect(nodes[0]).toEqual(rectangle(0));
});

test("active culling scans nodes and edges once, keeping forced items and crossings", () => {
  const nodes = Array.from({ length: 3000 }, (_, i) => rectangle(i - 1));
  const connections = nodes.slice(1).map((node, i) => ({ from: nodes[i].id, to: node.id }));
  let enumerations = 0;
  let edgeReads = 0;
  const input: ViewportRenderCullInput = {
    nodesById: new Proxy(Object.fromEntries(nodes.map(n => [n.id, n])), {
      ownKeys(target) { enumerations++; return Reflect.ownKeys(target); },
    }),
    zonesById: {},
    connections: new Proxy(connections, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) edgeReads++;
        return Reflect.get(target, key, receiver);
      },
    }),
    transform: { x: -160, y: 0, k: 1 }, viewportWidth: 100, viewportHeight: 400,
    forceIncludeItemIds: [nodes[10].id], forceIncludeConnectionIndices: [99],
  };
  const visible = computeViewportRenderCull(input);
  expect(enumerations).toBe(1);
  expect(edgeReads).toBe(connections.length);
  expect(visible.visibleItemIds).toEqual(new Set([nodes[10].id]));
  expect(visible.visibleConnectionIndices).toEqual(new Set([1, 9, 10, 99]));
  for (const overrides of [{ enabled: false }, { viewportWidth: 0 }, { transform: { x: 0, y: 0, k: 0 } }]) {
    const all = computeViewportRenderCull({ ...input, ...overrides });
    expect(all.enabled).toBe(false);
    expect(all.visibleItemIds.size).toBe(nodes.length);
    expect(all.visibleConnectionIndices).toEqual(new Set(connections.keys()));
  }
});
