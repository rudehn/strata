// Where to put new nodes, many at once.
import { FAR, Spots } from "./freeSpot.ts";
import type { Point, Rect } from "./geometry.ts";
import type { LayerId } from "./layers.ts";
import { placesOf, positionOf, snap } from "./places.ts";
import type { Graph, GraphNode, Operation } from "./schema.ts";

// Between a node and one put right of it, which leaves room for their connection's name.
const GAP = 64;
// Between one node and the next below it.
const BELOW = 16;
// How far from what it connects to a node is still near it. Farther than this it goes beside everything, which also
// keeps the search short where there is no room.
const REACH = 480;

/** For one layer, the node directly in it that contains a node or is it, each worked out once, as in layers.ts. */
function cardsOf(graph: Graph, layer: LayerId): (id: string) => string | undefined {
  const known = new Map<string, string | undefined>();
  return (start) => {
    const below: string[] = [];
    let node = graph.nodes.get(start)!;
    while (!known.has(node.id) && node.parentId !== layer && node.parentId !== null) {
      below.push(node.id);
      node = graph.nodes.get(node.parentId)!;
    }
    const card = known.has(node.id) ? known.get(node.id) : node.parentId === layer ? node.id : undefined;
    known.set(node.id, card);
    for (const each of below) known.set(each, card);
    return card;
  };
}

/** The nearest of the asked nodes that is a node or contains it, each worked out once. */
function askedOver(graph: Graph, asked: ReadonlySet<string>): (id: string | null) => string | null {
  const known = new Map<string, string | null>();
  return (start) => {
    const below: string[] = [];
    let id = start;
    while (id !== null && !known.has(id) && !asked.has(id)) {
      below.push(id);
      id = graph.nodes.get(id)!.parentId;
    }
    const found = id === null || asked.has(id) ? id : known.get(id)!;
    for (const each of below) known.set(each, found);
    return found;
  };
}

/** For each of the nodes, what it connects to in its own layer, also from inside either. */
function neighboursOf(graph: Graph, asked: ReadonlySet<string>): Map<string, string[]> {
  const neighbours = new Map<string, string[]>();
  const layers = new Map<LayerId, (id: string) => string | undefined>();
  const over = askedOver(graph, asked);
  const note = (end: string, otherEnd: string) => {
    for (let id = over(end); id !== null; id = over(graph.nodes.get(id)!.parentId)) {
      const layer = graph.nodes.get(id)!.parentId;
      let cardOf = layers.get(layer);
      if (!cardOf) layers.set(layer, (cardOf = cardsOf(graph, layer)));
      const other = cardOf(otherEnd);
      // None, if the connection leaves the layer, and itself, if it stays inside.
      if (other === undefined || other === id) continue;
      const found = neighbours.get(id);
      if (found) found.push(other);
      else neighbours.set(id, [other]);
    }
  };
  for (const { sourceId, targetId } of graph.edges.values()) {
    note(sourceId, targetId);
    note(targetId, sourceId);
  }
  return neighbours;
}

/**
 * Where the nodes of one layer of `before` were that are no longer there in `graph`, or elsewhere. While that is only
 * proposed, the canvas still draws them there.
 */
function leftBehind(graph: Graph, before: readonly GraphNode[]): Rect[] {
  const drawn = placesOf(before, new Map());
  return before.flatMap((node) => {
    const now = graph.nodes.get(node.id);
    if (now && now.parentId === node.parentId && now.x === node.x && now.y === node.y) return [];
    return [{ ...node, ...positionOf(node, drawn) }];
  });
}

/** Places the nodes of one layer among those that stay where they are, and keeps off what is taken besides. */
function placeInLayer(
  nodes: readonly GraphNode[],
  there: readonly GraphNode[],
  taken: readonly Rect[],
  neighbours: ReadonlyMap<string, string[]>,
): Map<string, Point> {
  const drawn = placesOf(there, new Map());
  const cards = new Map<string, Rect>(there.map((node) => [node.id, { ...node, ...positionOf(node, drawn) }]));
  const spots = new Spots([...cards.values(), ...taken]);

  // The column beside what is there, for those that are near nothing. What is too far off to go beside is not.
  let right = -Infinity;
  let top = Infinity;
  for (const { x, y, width } of [...cards.values(), ...taken]) {
    if (x + width <= FAR && Math.abs(y) <= FAR) [right, top] = [Math.max(right, x + width), Math.min(top, y)];
  }
  const beside = right < -FAR ? { x: 0, y: 0 } : { x: snap(right + GAP), y: snap(top) };
  const rows = Math.ceil(Math.sqrt(nodes.length));
  let next = beside;
  let columnTop = beside.y;
  let inColumn = 0;
  // The sizes that there is no room for anywhere, as under a card that covers everything. None at least as wide and
  // as high has room either.
  const nowhere: { width: number; height: number }[] = [];
  const aside = (size: { width: number; height: number }) => {
    if (nowhere.some(({ width, height }) => size.width >= width && size.height >= height)) return next;
    const spot = spots.nearest(next, size);
    if (!spot) {
      // Where not even the smallest card has room, that settles every size at once.
      const none = { width: 0, height: 0 };
      nowhere.push(spots.nearest(next, none) ? size : none);
      return next;
    }
    // The next column starts level with this one, which may have had to go far to find room.
    if (inColumn % rows === 0) columnTop = spot.y;
    inColumn += 1;
    next =
      inColumn % rows === 0
        ? { x: snap(spot.x + size.width + GAP), y: columnTop }
        : { x: spot.x, y: snap(spot.y + size.height + BELOW) };
    return spot;
  };

  // What has no room near it will have none later either.
  const crowded = new Set<string>();
  const near = (anchor: string, size: { width: number; height: number }) => {
    const key = `${anchor} ${size.width} ${size.height}`;
    if (crowded.has(key)) return undefined;
    const { x, y, width } = cards.get(anchor)!;
    // Right of one that is too far off, or too wide, is nowhere to put anything.
    if (Math.abs(x) > FAR || Math.abs(y) > FAR || x + width > FAR) return undefined;
    const spot = spots.nearest({ x: snap(x + width + GAP), y: snap(y) }, size, REACH);
    if (!spot) crowded.add(key);
    return spot;
  };

  // Breadth first from those that connect to what is there, each then near the one that led to it.
  const waiting = new Map(nodes.map((node) => [node.id, node]));
  const queue: { node: GraphNode; anchor?: string }[] = [];
  const enqueue = (node: GraphNode, anchor?: string) => {
    waiting.delete(node.id);
    queue.push({ node, anchor });
  };
  for (const node of nodes) {
    const anchor = neighbours.get(node.id)?.find((id) => cards.has(id));
    if (anchor !== undefined) enqueue(node, anchor);
  }
  const places = new Map<string, Point>();
  let at = 0;
  while (places.size < nodes.length) {
    if (at === queue.length) enqueue(waiting.values().next().value!);
    const { node, anchor } = queue[at++]!;
    const { id, width, height } = node;
    const size = { width, height };
    const spot = (anchor === undefined ? undefined : near(anchor, size)) ?? aside(size);
    const card = { ...spot, ...size };
    spots.add(card);
    cards.set(id, card);
    places.set(id, spot);
    for (const other of neighbours.get(id) ?? []) {
      const found = waiting.get(other);
      if (found) enqueue(found, id);
    }
  }
  return places;
}

/**
 * Gives every node in `ids` a free place in its layer, near what it connects to there.
 *
 * @param before The model that `graph` is proposed for, whose places count as taken too.
 */
export function placeNodes(graph: Graph, ids: readonly string[], before?: Graph): Operation[] {
  const asked = new Set(ids.filter((id) => graph.nodes.has(id)));
  const layers = new Map<LayerId, { nodes: GraphNode[]; there: GraphNode[] }>();
  for (const id of asked) {
    const node = graph.nodes.get(id)!;
    const layer = layers.get(node.parentId);
    if (layer) layer.nodes.push(node);
    else layers.set(node.parentId, { nodes: [node], there: [] });
  }
  for (const node of graph.nodes.values()) {
    if (!asked.has(node.id)) layers.get(node.parentId)?.there.push(node);
  }
  const neighbours = neighboursOf(graph, asked);
  const was = new Map<LayerId, GraphNode[]>();
  for (const node of before?.nodes.values() ?? []) {
    if (!layers.has(node.parentId)) continue;
    const found = was.get(node.parentId);
    if (found) found.push(node);
    else was.set(node.parentId, [node]);
  }
  return [...layers].flatMap(([layer, { nodes, there }]) =>
    [...placeInLayer(nodes, there, leftBehind(graph, was.get(layer) ?? []), neighbours)].flatMap(([id, { x, y }]): Operation[] => {
      const node = graph.nodes.get(id)!;
      return node.x === x && node.y === y ? [] : [{ op: "updateNode", id, set: { x, y } }];
    }),
  );
}
