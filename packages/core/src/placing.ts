// Where to put new nodes, many at once.
import { Spots } from "./freeSpot.ts";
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

/** The nodes directly in one layer that each end of a connection is in, where those are two. */
function cardsJoined(graph: Graph, sourceId: string, targetId: string): [string, string] | undefined {
  // The child that leads to the source, for each layer that it is inside.
  const above = new Map<LayerId, string>();
  for (let node = graph.nodes.get(sourceId); node; node = graph.nodes.get(node.parentId ?? "")) {
    above.set(node.parentId, node.id);
  }
  for (let node = graph.nodes.get(targetId); node; node = graph.nodes.get(node.parentId ?? "")) {
    const other = above.get(node.parentId);
    if (other !== undefined) return other === node.id ? undefined : [other, node.id];
  }
  return undefined;
}

/** For each of the nodes, what it connects to in its own layer, also from inside either. */
function neighboursOf(graph: Graph, asked: ReadonlySet<string>): Map<string, string[]> {
  const neighbours = new Map<string, string[]>();
  const note = (id: string, other: string) => {
    if (!asked.has(id)) return;
    const found = neighbours.get(id);
    if (found) found.push(other);
    else neighbours.set(id, [other]);
  };
  for (const { sourceId, targetId } of graph.edges.values()) {
    const joined = cardsJoined(graph, sourceId, targetId);
    if (!joined) continue;
    note(joined[0], joined[1]);
    note(joined[1], joined[0]);
  }
  return neighbours;
}

/** Places the nodes of one layer among those that stay where they are. */
function placeInLayer(
  nodes: readonly GraphNode[],
  there: readonly GraphNode[],
  neighbours: ReadonlyMap<string, string[]>,
): Map<string, Point> {
  const drawn = placesOf(there, new Map());
  const cards = new Map<string, Rect>(there.map((node) => [node.id, { ...node, ...positionOf(node, drawn) }]));
  const spots = new Spots([...cards.values()]);

  // The column beside what is there, for those that are near nothing.
  let right = -Infinity;
  let top = Infinity;
  for (const { x, y, width } of cards.values()) [right, top] = [Math.max(right, x + width), Math.min(top, y)];
  const beside = cards.size === 0 ? { x: 0, y: 0 } : { x: snap(right + GAP), y: snap(top) };
  const rows = Math.ceil(Math.sqrt(nodes.length));
  let next = beside;
  let inColumn = 0;
  const aside = (size: { width: number; height: number }) => {
    const spot = spots.nearest(next, size)!;
    inColumn += 1;
    next =
      inColumn % rows === 0
        ? { x: snap(spot.x + size.width + GAP), y: beside.y }
        : { x: spot.x, y: snap(spot.y + size.height + BELOW) };
    return spot;
  };

  // What has no room near it will have none later either.
  const crowded = new Set<string>();
  const near = (anchor: string, size: { width: number; height: number }) => {
    const key = `${anchor} ${size.width} ${size.height}`;
    if (crowded.has(key)) return undefined;
    const { x, y, width } = cards.get(anchor)!;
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

/** Gives every node in `ids` a free place in its layer, near what it connects to there. */
export function placeNodes(graph: Graph, ids: readonly string[]): Operation[] {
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
  return [...layers.values()].flatMap(({ nodes, there }) =>
    [...placeInLayer(nodes, there, neighbours)].flatMap(([id, { x, y }]): Operation[] => {
      const node = graph.nodes.get(id)!;
      return node.x === x && node.y === y ? [] : [{ op: "updateNode", id, set: { x, y } }];
    }),
  );
}
