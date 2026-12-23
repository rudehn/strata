// The edits the canvas makes, each with the words history will show for it.
import { DEFAULT_NODE_SIZE, deletionImpact } from "@strata/core";
import type { Graph, GraphNode, LayerId, LayerLine, Operation } from "@strata/core";
import { randomId } from "../lib/randomId.ts";
import type { EditorStore, Selection } from "./store.ts";

export interface Point {
  x: number;
  y: number;
}

/** What to call a node, which may have no name. */
export const nameOf = (node: GraphNode | undefined) => node?.name.trim() || "unnamed node";

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

/** @returns the new node's id, or undefined if it could not be added. */
export function addNode(store: EditorStore, layer: LayerId, { x, y }: Point): string | undefined {
  const node: GraphNode = {
    ...DEFAULT_NODE_SIZE,
    id: randomId(),
    parentId: layer,
    type: "",
    name: "New node",
    description: "",
    properties: {},
    x,
    y,
  };
  return store.getState().edit("Add node", [{ op: "addNode", node }]) ? undefined : node.id;
}

export function renameNode(store: EditorStore, id: string, name: string): void {
  const { graph, edit } = store.getState();
  const node = graph.nodes.get(id);
  if (!node || node.name === name) return;
  edit(`Rename ${nameOf(node)} to ${name.trim() || "nothing"}`, [{ op: "updateNode", id, set: { name } }]);
}

export function moveNodes(store: EditorStore, moves: ReadonlyMap<string, Point>): void {
  const { graph, edit } = store.getState();
  const moved = [...moves].filter(([id, { x, y }]) => {
    const node = graph.nodes.get(id);
    return node && (node.x !== x || node.y !== y);
  });
  const [first] = moved;
  if (!first) return;
  const what = moved.length === 1 ? nameOf(graph.nodes.get(first[0])) : count(moved.length, "node");
  edit(
    `Move ${what}`,
    moved.map(([id, { x, y }]) => ({ op: "updateNode", id, set: { x, y } })),
  );
}

export function connect(store: EditorStore, sourceId: string, targetId: string): void {
  const { graph, edit } = store.getState();
  const [source, target] = [graph.nodes.get(sourceId), graph.nodes.get(targetId)];
  if (!source || !target) return;
  const edge = { id: randomId(), sourceId, targetId, type: "", name: "", properties: {} };
  edit(`Connect ${nameOf(source)} to ${nameOf(target)}`, [{ op: "addEdge", edge }]);
}

export interface Deletion {
  /** What goes, such as "API" or "3 nodes". */
  what: string;
  operations: Operation[];
  /** Set when more than what is selected would go, to be asked about first. */
  question?: string;
}

function hasAncestorIn(graph: Graph, node: GraphNode, ids: ReadonlySet<string>): boolean {
  for (let parent = node.parentId; parent !== null; parent = graph.nodes.get(parent)?.parentId ?? null) {
    if (ids.has(parent)) return true;
  }
  return false;
}

/**
 * What deleting the selection would do, or undefined if nothing is selected.
 * @param lines The lines on screen: one that stands for several connections is asked about before they go.
 */
export function deletionOf(graph: Graph, selection: Selection, lines: readonly LayerLine[] = []): Deletion | undefined {
  // Removing a container removes what is in it, and removing that again would fail.
  const nodes = [...selection.nodes].flatMap((id) => {
    const node = graph.nodes.get(id);
    return node && !hasAncestorIn(graph, node, selection.nodes) ? [node] : [];
  });
  const edges = [...selection.edges].filter((id) => graph.edges.has(id));
  const [first] = nodes;
  const things = [
    ...(first ? [nodes.length === 1 ? nameOf(first) : count(nodes.length, "node")] : []),
    ...(edges.length > 0 ? [count(edges.length, "connection")] : []),
  ];
  if (things.length === 0) return undefined;
  // Connections that go with the nodes are part of the news only when they were selected on their own.
  const what = !first && edges.length === 1 ? "connection" : things[0]!;

  const ids = nodes.map(({ id }) => id);
  const { containedNodes } = deletionImpact(graph, ids);
  const going = new Set(ids);
  for (const node of graph.nodes.values()) {
    if (hasAncestorIn(graph, node, selection.nodes)) going.add(node.id);
  }
  let others = 0;
  for (const { id, sourceId, targetId } of graph.edges.values()) {
    if (!selection.edges.has(id) && (going.has(sourceId) || going.has(targetId))) others += 1;
  }
  const extra = [
    ...(containedNodes > 0 ? [count(containedNodes, "node") + " inside"] : []),
    ...(others > 0 ? [count(others, "connection")] : []),
  ];
  const verb = containedNodes + others === 1 ? "goes" : "go";
  const them = nodes.length === 1 ? "it" : "them";
  // Those that go with a node anyway have been counted, or are between what was selected.
  const combined = lines.some(
    (line) =>
      line.edges.length > 1 &&
      line.edges.every(({ id, sourceId, targetId }) => {
        return selection.edges.has(id) && !going.has(sourceId) && !going.has(targetId);
      }),
  );
  const asked =
    extra.length > 0
      ? `${extra.join(" and ")} ${verb} with ${them}.`
      : combined
        ? nodes.length === 0 && lines.filter((line) => line.edges.every(({ id }) => selection.edges.has(id))).length === 1
          ? "They are drawn as one line here."
          : "Some of the connections are drawn as one line here."
        : undefined;

  return {
    what,
    operations: [
      ...edges.map((id): Operation => ({ op: "removeEdge", id })),
      ...ids.map((id): Operation => ({ op: "removeNode", id })),
    ],
    question: asked && `Delete ${what}? ${asked}`,
  };
}
