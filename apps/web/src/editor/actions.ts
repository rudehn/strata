// The edits the canvas makes, each with the words history will show for it.
import { DEFAULT_NODE_SIZE, deletionImpact, placesOf, positionOf, roomFor, snap } from "@strata/core";
import type { EdgeColor, EdgePattern, Graph, GraphEdge, GraphNode, LayerId, LayerLine, Operation, Point, Rect } from "@strata/core";
import { randomId } from "../lib/randomId.ts";
import type { EditorStore, Selection } from "./store.ts";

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

/** What to call what a layer shows: its open node, or at the top the model. */
export const layerName = (graph: Graph, layer: LayerId) => (layer === null ? graph.name : nameOf(graph.nodes.get(layer)));

/**
 * Puts the cards of a layer at these places, as one change. Only those whose place differs are changed, and one without
 * a place of its own is given it.
 * @returns whether anything was changed, or why it was refused.
 */
export function arrangeNodes(
  store: EditorStore,
  layer: LayerId,
  places: ReadonlyMap<string, Point>,
): "arranged" | "already" | { refused: string } {
  const { graph, edit } = store.getState();
  const operations = [...places].flatMap(([id, { x, y }]): Operation[] => {
    const node = graph.nodes.get(id);
    return node && node.parentId === layer && (node.x !== x || node.y !== y)
      ? [{ op: "updateNode", id, set: { x, y } }]
      : [];
  });
  if (operations.length === 0) return "already";
  const error = edit(`Arrange ${layerName(graph, layer)}`, operations);
  return error ? { refused: error.message } : "arranged";
}

/**
 * Gives nodes new sizes, their top left corners staying where they are: one change.
 * @returns why it was not made, or null.
 */
export function resizeNodes(
  store: Pick<EditorStore, "getState">,
  sizes: ReadonlyMap<string, { width: number; height: number }>,
  summary: (what: string, changed: number) => string,
): string | null {
  const { graph, edit } = store.getState();
  const changed = [...sizes].filter(([id, { width, height }]) => {
    const node = graph.nodes.get(id);
    return node && (node.width !== width || node.height !== height);
  });
  const [first] = changed;
  if (!first) return null;
  const what = changed.length === 1 ? nameOf(graph.nodes.get(first[0])) : count(changed.length, "node");
  const error = edit(
    summary(what, changed.length),
    changed.map(([id, set]): Operation => ({ op: "updateNode", id, set })),
  );
  return error?.message ?? null;
}

/** @returns the new connection's id, or undefined if it could not be made. */
export function connect(store: EditorStore, sourceId: string, targetId: string): string | undefined {
  const { graph, edit } = store.getState();
  const [source, target] = [graph.nodes.get(sourceId), graph.nodes.get(targetId)];
  if (!source || !target) return undefined;
  const edge = { id: randomId(), sourceId, targetId, type: "", name: "", color: null, pattern: null, properties: {} };
  return edit(`Connect ${nameOf(source)} to ${nameOf(target)}`, [{ op: "addEdge", edge }]) ? undefined : edge.id;
}

/**
 * Turns a connection round, keeping all else that it is. One from a node to itself has no ends to swap.
 * @returns why it was not made, or null.
 */
export function swapEnds(store: Pick<EditorStore, "getState">, id: string): string | null {
  const { graph, edit } = store.getState();
  const edge = graph.edges.get(id);
  if (!edge || edge.sourceId === edge.targetId) return null;
  const { sourceId, targetId } = edge;
  const ends = `from ${nameOf(graph.nodes.get(sourceId))} to ${nameOf(graph.nodes.get(targetId))}`;
  const error = edit(`Swap the ends of the connection ${ends}`, [
    { op: "updateEdge", id, set: { sourceId: targetId, targetId: sourceId } },
  ]);
  return error?.message ?? null;
}

/**
 * Chooses a color or pattern for connections, or with null lets them go by type again: one change.
 * @returns why it was not made, or null.
 */
export function setLook(
  store: Pick<EditorStore, "getState">,
  edgeIds: Iterable<string>,
  part: { color?: EdgeColor | null; pattern?: EdgePattern | null },
): string | null {
  const { graph, edit } = store.getState();
  const fields = Object.keys(part) as (keyof typeof part)[];
  const changed = [...edgeIds].flatMap((id) => {
    const edge = graph.edges.get(id);
    return edge && fields.some((field) => edge[field] !== part[field]) ? [edge] : [];
  });
  const [first] = changed;
  if (!first) return null;
  const ends = () => `from ${nameOf(graph.nodes.get(first.sourceId))} to ${nameOf(graph.nodes.get(first.targetId))}`;
  const of = changed.length === 1 ? `the connection ${ends()}` : count(changed.length, "connection");
  const error = edit(
    `Change the ${fields.join(" and ")} of ${of}`,
    changed.map(({ id }): Operation => ({ op: "updateEdge", id, set: part })),
  );
  return error?.message ?? null;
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

/** "2 connections", with how many of them are hidden. */
function connectionsGoing(total: number, hidden: number): string {
  if (hidden === 0) return count(total, "connection");
  if (hidden === total) return count(total, "hidden connection");
  return `${count(total, "connection")}, ${hidden} of them hidden,`;
}

interface Going {
  /** How many of the selected nodes go, not counting those inside another of them. */
  nodes: number;
  /** The selected connections. */
  edges: readonly string[];
  containedNodes: number;
  /** Connections that go beyond what is seen to be selected, and how many of those are hidden. */
  others: number;
  unseen: number;
  selection: Selection;
  going: ReadonlySet<string>;
  lines: readonly LayerLine[];
}

/** What is to be said before agreeing to a deletion, if it takes more than what is selected. */
function askedAbout({ nodes, edges, containedNodes, others, unseen, selection, going, lines }: Going): string | undefined {
  // Connections alone take nothing with them: only hidden ones among those selected are news.
  if (nodes === 0 && unseen > 0) {
    if (edges.length === 1) return "It is hidden.";
    return `${unseen} of them ${unseen === 1 ? "is" : "are"} hidden.`;
  }
  const extra = [
    ...(containedNodes > 0 ? [count(containedNodes, "node") + " inside"] : []),
    ...(others > 0 ? [connectionsGoing(others, unseen)] : []),
  ];
  if (extra.length > 0) {
    const verb = containedNodes + others === 1 ? "goes" : "go";
    return `${extra.join(" and ")} ${verb} with ${nodes === 1 ? "it" : "them"}.`;
  }
  // Those that go with a node anyway have been counted, or are between what was selected.
  const combined = lines.some(
    (line) =>
      line.edges.length > 1 &&
      line.edges.every(({ id, sourceId, targetId }) => {
        return selection.edges.has(id) && !going.has(sourceId) && !going.has(targetId);
      }),
  );
  if (!combined) return undefined;
  const whole = lines.filter((line) => line.edges.every(({ id }) => selection.edges.has(id)));
  return nodes === 0 && whole.length === 1
    ? "They are drawn as one line here."
    : "Some of the connections are drawn as one line here.";
}

/**
 * What deleting the selection would do, or undefined if nothing is selected.
 * @param lines The lines on screen: one that stands for several connections is asked about before they go.
 * @param hidden The types of connection that are not drawn: none of those goes without it being said.
 */
export function deletionOf(
  graph: Graph,
  selection: Selection,
  lines: readonly LayerLine[] = [],
  hidden: ReadonlySet<string> = new Set(),
): Deletion | undefined {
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
  // What goes beyond what is seen to be selected: the connections of the nodes, and any that are hidden.
  let others = 0;
  let unseen = 0;
  for (const { id, sourceId, targetId, type } of graph.edges.values()) {
    const selected = selection.edges.has(id);
    if (selected ? !hidden.has(type) : !going.has(sourceId) && !going.has(targetId)) continue;
    others += 1;
    if (hidden.has(type)) unseen += 1;
  }
  const asked = askedAbout({ nodes: nodes.length, edges, containedNodes, others, unseen, selection, going, lines });

  return {
    what,
    operations: [
      ...edges.map((id): Operation => ({ op: "removeEdge", id })),
      ...ids.map((id): Operation => ({ op: "removeNode", id })),
    ],
    question: asked && `Delete ${what}? ${asked}`,
  };
}

/** The ids of these nodes and of everything inside them, each container before what is in it. */
export function withContents(graph: Graph, ids: Iterable<string>): Set<string> {
  const contents = new Map<string, string[]>();
  for (const { id, parentId } of graph.nodes.values()) {
    if (parentId === null) continue;
    const inside = contents.get(parentId);
    if (inside) inside.push(id);
    else contents.set(parentId, [id]);
  }
  const all = new Set<string>();
  const add = (id: string) => all.add(id);
  for (const id of ids) if (graph.nodes.has(id)) add(id);
  // A set's iterator also visits what is added while it runs, which walks every depth.
  for (const id of all) contents.get(id)?.forEach(add);
  return all;
}

/** The nodes asked for, without those that are inside another of them and so come along with it. */
function outermost(graph: Graph, ids: readonly string[]): GraphNode[] {
  const asked = new Set(ids);
  return [...asked].flatMap((id) => {
    const node = graph.nodes.get(id);
    return node && !hasAncestorIn(graph, node, asked) ? [node] : [];
  });
}

export interface PlacingOptions {
  /** Where the nodes without a position are drawn, which is added to for those that have not been. */
  places?: Map<string, Point>;
  /** Told why nothing was changed. */
  refused?: (message: string) => void;
  /** Whether a card there would be on a line, which copies keep clear of where they can. */
  crossed?: (card: Rect) => boolean;
}

const childrenOf = (graph: Graph, layer: LayerId) => [...graph.nodes.values()].filter((node) => node.parentId === layer);

/** Where each of these nodes is drawn, in the layer it is in. */
function drawnAt(graph: Graph, nodes: readonly GraphNode[], places: Map<string, Point>): Point[] {
  for (const layer of new Set(nodes.map(({ parentId }) => parentId))) placesOf(childrenOf(graph, layer), places);
  return nodes.map((node) => positionOf(node, places));
}

/**
 * Where the nodes go in a layer: in free space of it, on the grid, keeping their arrangement.
 * @param near Where to look from: where they are wanted, given the size they take up and what is there.
 */
function arranged(
  graph: Graph,
  nodes: readonly GraphNode[],
  layer: LayerId,
  places: Map<string, Point>,
  near: (corner: Point, size: { width: number; height: number }, taken: readonly GraphNode[]) => Point,
  crossed?: PlacingOptions["crossed"],
): Point[] {
  const at = drawnAt(graph, nodes, places);
  const corner = { x: Math.min(...at.map(({ x }) => x)), y: Math.min(...at.map(({ y }) => y)) };
  const size = {
    width: Math.max(...at.map(({ x }, index) => x + nodes[index]!.width)) - corner.x,
    height: Math.max(...at.map(({ y }, index) => y + nodes[index]!.height)) - corner.y,
  };
  const there = childrenOf(graph, layer);
  placesOf(there, places);
  const taken = there.map((node) => ({ ...node, ...positionOf(node, places) }));
  const wanted = near(corner, size, taken);
  const spot = roomFor({ x: snap(wanted.x), y: snap(wanted.y) }, size, taken, crossed);
  // Only the corner is on the grid: snapping each would shift those that are off it against one another.
  return at.map(({ x, y }) => ({ x: spot.x + (x - corner.x), y: spot.y + (y - corner.y) }));
}

/** The middle of what is there, so that what arrives is put by it. */
function amid(corner: Point, size: { width: number; height: number }, taken: readonly GraphNode[]): Point {
  if (taken.length === 0) return corner;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y, width, height } of taken) {
    [left, top] = [Math.min(left, x!), Math.min(top, y!)];
    [right, bottom] = [Math.max(right, x! + width), Math.max(bottom, y! + height)];
  }
  return { x: (left + right - size.width) / 2, y: (top + bottom - size.height) / 2 };
}

/** What a change to these nodes is called. */
const whatIs = (nodes: readonly GraphNode[]) => (nodes.length === 1 ? nameOf(nodes[0]) : count(nodes.length, "node"));

/** Puts the nodes in another node, or at the top, with all their connections. */
export function moveInto(
  store: EditorStore,
  ids: readonly string[],
  layer: LayerId,
  { places = new Map(), refused }: PlacingOptions = {},
): void {
  const { graph, edit } = store.getState();
  const nodes = outermost(graph, ids).filter((node) => node.parentId !== layer);
  if (nodes.length === 0) return;
  const to = arranged(graph, nodes, layer, places, amid);
  const where = layer === null ? "to the top" : `into ${nameOf(graph.nodes.get(layer))}`;
  const error = edit(
    `Move ${whatIs(nodes)} ${where}`,
    nodes.map(({ id }, index): Operation => ({ op: "updateNode", id, set: { parentId: layer, ...to[index]! } })),
  );
  if (error) refused?.(error.message);
}

/**
 * Copies the nodes with everything inside them, and the connections whose ends are both copied. The copies are placed
 * in free space nearby and selected, as are the copies of the selected connections.
 * @returns the ids of the copies of `ids`, or undefined if they could not be made.
 */
export function duplicate(
  store: EditorStore,
  ids: readonly string[],
  { places = new Map(), refused, crossed }: PlacingOptions = {},
): string[] | undefined {
  const { graph, edit, selection } = store.getState();
  const nodes = outermost(graph, ids);
  const [first] = nodes;
  if (!first) return undefined;
  const to = arranged(graph, nodes, first.parentId, places, (corner) => corner, crossed);
  const placed = new Map(nodes.map(({ id }, index) => [id, to[index]!]));
  const copies = new Map([...withContents(graph, placed.keys())].map((id) => [id, randomId()]));
  const operations: Operation[] = [...copies].map(([id, copy]) => {
    const node = graph.nodes.get(id)!;
    const parentId = node.parentId === null ? null : (copies.get(node.parentId) ?? node.parentId);
    return { op: "addNode", node: { ...node, ...placed.get(id), id: copy, parentId } };
  });
  const edges = new Map<string, GraphEdge>();
  for (const edge of graph.edges.values()) {
    const [sourceId, targetId] = [copies.get(edge.sourceId), copies.get(edge.targetId)];
    if (sourceId === undefined || targetId === undefined) continue;
    edges.set(edge.id, { ...edge, id: randomId(), sourceId, targetId });
  }
  for (const edge of edges.values()) operations.push({ op: "addEdge", edge });
  const error = edit(`Duplicate ${whatIs(nodes)}`, operations);
  if (error) {
    refused?.(error.message);
    return undefined;
  }
  const made = nodes.map(({ id }) => copies.get(id)!);
  store.getState().select({
    nodes: new Set(made),
    edges: new Set([...selection.edges].flatMap((id) => edges.get(id)?.id ?? [])),
  });
  return made;
}
