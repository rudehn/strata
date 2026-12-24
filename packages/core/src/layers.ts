import type { Graph, GraphEdge, GraphNode } from "./schema.ts";

/** null is the top of the model. */
export type LayerId = string | null;

export interface LayerLine {
  /** The edge's own id, or `${sourceId}>${targetId}` when it stands for several. */
  id: string;
  /** The cards it joins: a node of the layer or a stand-in. */
  sourceId: string;
  targetId: string;
  /** In the model's order; never empty. */
  edges: readonly GraphEdge[];
}

export interface LayerView {
  nodes: readonly GraphNode[];
  standIns: readonly GraphNode[];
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

  const cardOf = cards(graph, layer);
  const standIns = new Set<GraphNode>();
  const lines: (LayerLine & { edges: GraphEdge[] })[] = [];
  const combined = new Map<string, (typeof lines)[number]>();
  for (const edge of graph.edges.values()) {
    if (hiddenTypes?.has(edge.type)) continue;
    const source = cardOf(edge.sourceId);
    const target = cardOf(edge.targetId);
    if (!source.inLayer && !target.inLayer) continue;
    const sourceId = source.node.id;
    const targetId = target.node.id;
    const moved = sourceId !== edge.sourceId || targetId !== edge.targetId;
    // Within one card there is nothing to draw, unless the card is connected to itself.
    if (sourceId === targetId && moved) continue;

    if (!source.inLayer) standIns.add(source.node);
    if (!target.inLayer) standIns.add(target.node);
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

  return { nodes, standIns: [...standIns], lines, inside };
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
interface Card {
  node: GraphNode;
  inLayer: boolean;
}

// Each node's card is worked out once, so a whole model takes one walk however deep it is.
function cards(graph: Graph, layer: LayerId): (id: string) => Card {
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
