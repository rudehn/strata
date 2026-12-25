import { collator } from "./order.ts";
import type { Graph, GraphEdge, GraphNode } from "./schema.ts";

/** null is the top of the model. */
export type LayerId = string | null;

/** The side of a layer that a card for something outside it is on: what leads into the layer comes from the left. */
export type Side = "left" | "right";

/** The id of the card for what is left out of a side. A node's id is a UUID, so it is that of none. */
export type MoreId = `more:${Side}`;
export const isMore = (id: string): id is MoreId => id.startsWith("more:");

export interface MoreCard {
  id: MoreId;
  /** What it stands for, the most connected first. */
  nodes: readonly GraphNode[];
}

/** The most cards on one side. With more to show, one of them stands for the rest. */
const MOST = 12;

export interface LayerLine {
  /** The edge's own id, or `${sourceId}>${targetId}` when it stands for several. */
  id: string;
  /** The cards it joins: a node of the layer, a stand-in or a "more" card. */
  sourceId: string;
  targetId: string;
  /** In the model's order; never empty. */
  edges: readonly GraphEdge[];
}

export interface LayerView {
  nodes: readonly GraphNode[];
  standIns: readonly GraphNode[];
  /** Cards that stand for the rest of what is outside on one side. Lines may end at their ids. */
  more: readonly MoreCard[];
  /** The side each stand-in and "more" card is on. */
  sideOf: ReadonlyMap<string, Side>;
  /** Connections of the open node itself to what is outside it, hidden types left out. They are not drawn. */
  own: readonly GraphEdge[];
  lines: readonly LayerLine[];
  /** How many nodes are directly inside each node in `nodes` that has any. */
  inside: ReadonlyMap<string, number>;
}

/**
 * What one layer of a model shows: what is directly inside a node, or the top for null.
 * A layer that is not in the graph has nothing inside it, so its view is empty; the caller checks first.
 */
export function layerView(graph: Graph, layer: LayerId, hiddenTypes?: ReadonlySet<string>): LayerView {
  const nodes: GraphNode[] = [];
  const inside = new Map<string, number>();
  for (const node of graph.nodes.values()) {
    if (node.parentId === layer) nodes.push(node);
    else if (node.parentId !== null && graph.nodes.get(node.parentId)?.parentId === layer) {
      inside.set(node.parentId, (inside.get(node.parentId) ?? 0) + 1);
    }
  }

  const cardOf = cardsIn(graph, layer);
  // What the layer draws, found in one walk over the model: the connection and the cards at its ends. What stands in
  // for something outside is only folded away once all of them have been counted.
  const drawn: GraphEdge[] = [];
  const ends: Card[] = [];
  // How many connections of each card outside lead into the layer, and how many out of it.
  const tallies = new Map<GraphNode, Tally>();
  const tally = (node: GraphNode) => {
    let found = tallies.get(node);
    if (!found) tallies.set(node, (found = { into: 0, out: 0 }));
    return found;
  };
  const own: GraphEdge[] = [];
  for (const edge of graph.edges.values()) {
    if (hiddenTypes?.has(edge.type)) continue;
    const source = cardOf(edge.sourceId);
    const target = cardOf(edge.targetId);
    if (source.inLayer) {
      if (!target.inLayer) tally(target.node).out += 1;
    } else if (target.inLayer) tally(source.node).into += 1;
    else {
      // Nothing is outside the top, so there the open node is null and no connection is its own.
      if ((edge.sourceId === layer) !== (edge.targetId === layer)) own.push(edge);
      continue;
    }
    drawn.push(edge);
    ends.push(source, target);
  }

  const { standIns, more, sideOf, folded } = outsideOf(tallies, layer);
  const lines: (LayerLine & { edges: GraphEdge[] })[] = [];
  const combined = new Map<string, (typeof lines)[number]>();
  for (const [at, edge] of drawn.entries()) {
    let sourceId: string = ends[2 * at]!.node.id;
    let targetId: string = ends[2 * at + 1]!.node.id;
    if (folded.size > 0) {
      sourceId = folded.get(sourceId) ?? sourceId;
      targetId = folded.get(targetId) ?? targetId;
    }
    const moved = sourceId !== edge.sourceId || targetId !== edge.targetId;
    // Within one card there is nothing to draw, unless the card is connected to itself.
    if (sourceId === targetId && moved) continue;

    // Only a moved end combines, so a connection between its own two ends stays on its own.
    const key = moved ? `${sourceId}>${targetId}` : null;
    const line = key === null ? undefined : combined.get(key);
    if (line) {
      line.id = `${sourceId}>${targetId}`;
      line.edges.push(edge);
    } else {
      const added = { id: edge.id, sourceId, targetId, edges: [edge] };
      lines.push(added);
      if (key !== null) combined.set(key, added);
    }
  }

  return { nodes, standIns, more, sideOf, own, lines, inside };
}

interface Tally {
  into: number;
  out: number;
}

interface Outside {
  standIns: GraphNode[];
  more: MoreCard[];
  sideOf: Map<string, Side>;
  /** The card that each node left out is behind. */
  folded: Map<string, MoreId>;
}

/** What stands in for what is outside the layer, and on which side. */
function outsideOf(tallies: ReadonlyMap<GraphNode, Tally>, layer: LayerId): Outside {
  const outside: Outside = { standIns: [], more: [], sideOf: new Map(), folded: new Map() };

  for (const side of ["left", "right"] as const) {
    const there = [...tallies].filter(([, { into, out }]) => (into > out ? "left" : "right") === side);
    for (const [node] of there) outside.sideOf.set(node.id, side);
    if (there.length <= MOST) continue;
    // The open node first, so that it is never left out, then the most connected, and by name between equals.
    there.sort(
      ([a, one], [b, other]) =>
        Number(b.id === layer) - Number(a.id === layer) ||
        other.into + other.out - one.into - one.out ||
        collator.compare(a.name.trim(), b.name.trim()) ||
        (a.id < b.id ? -1 : 1),
    );
    const id: MoreId = `more:${side}`;
    const rest = there.slice(MOST - 1).map(([node]) => node);
    for (const node of rest) {
      outside.folded.set(node.id, id);
      outside.sideOf.delete(node.id);
    }
    outside.more.push({ id, nodes: rest });
    outside.sideOf.set(id, side);
  }
  for (const node of tallies.keys()) if (!outside.folded.has(node.id)) outside.standIns.push(node);
  return outside;
}

/** A connection with one end somewhere inside a node and the other outside it. */
export interface FromInside {
  edge: GraphEdge;
  insideId: string;
  outsideId: string;
}

/**
 * The connections that are drawn on a node's card and are not its own: one end inside it, at any depth, and the other
 * outside. In the model's order.
 */
export function connectionsFromInside(graph: Pick<Graph, "nodes" | "edges">, id: string): FromInside[] {
  return connectionsFromInsideEach(graph, [id]).get(id)!;
}

/** The same for several nodes at once, in one walk through the connections. */
export function connectionsFromInsideEach(
  graph: Pick<Graph, "nodes" | "edges">,
  ids: readonly string[],
): Map<string, FromInside[]> {
  const found = new Map<string, FromInside[]>(ids.map((id) => [id, []]));
  // For each node, which of those asked for it is inside, worked out once, climbing in a loop as cards() does.
  const known = new Map<string, readonly string[]>();
  const containing = (start: string): readonly string[] => {
    const below: GraphNode[] = [];
    let node = graph.nodes.get(start)!;
    while (!known.has(node.id) && node.parentId !== null) {
      below.push(node);
      node = graph.nodes.get(node.parentId)!;
    }
    let over = known.get(node.id) ?? [];
    known.set(node.id, over);
    for (const child of below.reverse()) {
      if (found.has(child.parentId!)) over = [...over, child.parentId!];
      known.set(child.id, over);
    }
    return over;
  };

  for (const edge of graph.edges.values()) {
    const { sourceId, targetId } = edge;
    const ofSource = containing(sourceId);
    const ofTarget = containing(targetId);
    for (const id of ofSource) {
      if (id !== targetId && !ofTarget.includes(id)) found.get(id)!.push({ edge, insideId: sourceId, outsideId: targetId });
    }
    for (const id of ofTarget) {
      if (id !== sourceId && !ofSource.includes(id)) found.get(id)!.push({ edge, insideId: targetId, outsideId: sourceId });
    }
  }
  return found;
}

/** From the outermost container down to the node itself; empty for null. */
export function pathTo(graph: Graph, id: LayerId): GraphNode[] {
  const path: GraphNode[] = [];
  for (let node = id === null ? undefined : graph.nodes.get(id); node; ) {
    path.push(node);
    node = node.parentId === null ? undefined : graph.nodes.get(node.parentId);
  }
  return path.reverse();
}

/** Where a connection to a node is drawn: a node of the layer, or a stand-in for something outside it. */
export interface Card {
  node: GraphNode;
  inLayer: boolean;
}

/**
 * The card that a connection to a node is drawn at in a layer, by the node's id. Each node's card is worked out once, so
 * a whole model takes one walk however deep it is.
 */
export function cardsIn(graph: Graph, layer: LayerId): (id: string) => Card {
  // The open node and what contains it stand in for themselves.
  const path = new Set<string>();
  const known = new Map<string, Card>();
  for (const node of pathTo(graph, layer)) {
    path.add(node.id);
    known.set(node.id, { node, inLayer: false });
  }

  return (id) => {
    let card = known.get(id);
    if (card) return card;
    // Climbs to a node whose card is known, or that settles its own, then works back down.
    // A loop rather than recursion, because nothing limits how deep a model goes.
    const below: GraphNode[] = [];
    let node = graph.nodes.get(id)!;
    while (node.parentId !== layer && node.parentId !== null && !known.has(node.parentId)) {
      below.push(node);
      node = graph.nodes.get(node.parentId)!;
    }
    card =
      node.parentId === layer
        ? { node, inLayer: true }
        : node.parentId === null
          ? { node, inLayer: false }
          : branch(node, known.get(node.parentId)!);
    known.set(node.id, card);
    for (const child of below.reverse()) {
      card = branch(child, card);
      known.set(child.id, card);
    }
    return card;
  };

  // A node shares its container's card, except where it leaves the layer's own path:
  // there it is the outermost container that does not also contain the layer.
  function branch(node: GraphNode, container: Card): Card {
    return path.has(node.parentId!) ? { node, inLayer: false } : container;
  }
}
