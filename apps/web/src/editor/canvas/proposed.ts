// What an open proposal draws over a layer. The model as it is stays what is drawn, selected, moved and saved: this is
// only what to lay over it.
import { cardsIn, changesTo, DEFAULT_NODE_SIZE, freeSpot, placesOf, positionOf, SNAP, snap } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, LayerId, LayerView, Point, Rect } from "@strata/core";
import { STAND_IN } from "@strata/core/drawing";

/** What a proposal would do to a node or a connection that there is. */
export type Mark = "changed" | "moved" | "removed";

/** A node as the proposal has it: one it adds, or one it would put here. */
export interface Ghost {
  node: GraphNode;
  kind: "added" | "moved";
  position: Point;
  /** How many nodes would be directly inside it, if any. */
  inside: number | undefined;
}

/**
 * A connection to be drawn between cards of the layer: one that the proposal adds or gives another end, or one there
 * already is, between cards that are drawn only for the proposal.
 */
export interface ProposedLine {
  edge: GraphEdge;
  /** The nodes whose cards it ends at, which may be outside the layer. */
  sourceId: string;
  targetId: string;
  source: GraphNode;
  target: GraphNode;
  /** The model has it between these two, so it is drawn as any connection is. */
  quiet: boolean;
}

export interface Overlay {
  ghosts: readonly Ghost[];
  lines: readonly ProposedLine[];
  /** By the id of a node or a connection, all over the model. */
  marks: ReadonlyMap<string, Mark>;
  /** How many nodes would be inside each card of the layer that has nothing inside it now. */
  inside: ReadonlyMap<string, number>;
  /** The layer is one that only the proposal has. */
  whole: boolean;
}

export const NOTHING: Overlay = { ghosts: [], lines: [], marks: new Map(), inside: new Map(), whole: false };

const PLACE = ["parentId", "x", "y"];

const where = (node: GraphNode, places: ReadonlyMap<string, Point>) => positionOf(node, places);

function marksOf(graph: Graph, proposed: Graph, places: ReadonlyMap<string, Point>): Map<string, Mark> {
  const marks = new Map<string, Mark>();
  for (const [id, was] of graph.nodes) {
    const now = proposed.nodes.get(id);
    if (!now) marks.set(id, "removed");
    if (!now || now === was) continue;
    const changes = changesTo(was, now);
    if (!changes) continue;
    const [from, to] = [where(was, places), where(now, places)];
    // A node without a place that is given the one it is shown at does not move.
    const moved = was.parentId !== now.parentId || from.x !== to.x || from.y !== to.y;
    if (moved) marks.set(id, "moved");
    else if (changes.properties || Object.keys(changes.set ?? {}).some((field) => !PLACE.includes(field))) {
      marks.set(id, "changed");
    }
  }
  for (const [id, was] of graph.edges) {
    const now = proposed.edges.get(id);
    if (!now) marks.set(id, "removed");
    else if (now !== was && changesTo(was, now)) marks.set(id, "changed");
  }
  return marks;
}

/** Whether this is a connection that the graph does not have, or not between these two. */
const isNew = (edge: GraphEdge, was: GraphEdge | undefined) =>
  was !== edge && (was?.sourceId !== edge.sourceId || was.targetId !== edge.targetId);

function workOut(graph: Graph, proposed: Graph, layer: LayerId, places: ReadonlyMap<string, Point>): Overlay {
  const marks = marksOf(graph, proposed, places);
  // A layer that only the proposal has is all proposed, also what there was before.
  const allNew = layer !== null && !graph.nodes.has(layer);
  // A proposal may remove the layer itself, which then has nothing to add to it.
  if (layer !== null && !proposed.nodes.has(layer)) return { ...NOTHING, marks };

  const there: GraphNode[] = [];
  const counts = new Map<string, number>();
  for (const node of proposed.nodes.values()) {
    if (node.parentId === layer) there.push(node);
    if (node.parentId !== null) counts.set(node.parentId, (counts.get(node.parentId) ?? 0) + 1);
  }
  const holding = new Set([...graph.nodes.values()].map(({ parentId }) => parentId));
  const inside = new Map<string, number>();
  for (const { id, parentId } of graph.nodes.values()) {
    const count = counts.get(id);
    if (parentId === layer && count && !holding.has(id)) inside.set(id, count);
  }
  // Those without a place get one as cards do, on a copy: what is only proposed is not to be remembered.
  const placed = placesOf(there, new Map(places));
  const ghosts = there.flatMap((node): Ghost[] => {
    const was = graph.nodes.get(node.id);
    const moved = was && (was.parentId !== node.parentId || marks.get(node.id) === "moved");
    if (was && !moved && !allNew) return [];
    return [{ node, kind: was ? "moved" : "added", position: where(node, placed), inside: counts.get(node.id) }];
  });
  // Cards that come from another layer, whose connections are not drawn here by anything else.
  const arrived = new Set(
    ghosts.flatMap(({ node, kind }) => (kind === "moved" && graph.nodes.get(node.id)!.parentId !== layer ? [node.id] : [])),
  );

  const cardOf = cardsIn(proposed, layer);
  const lines: ProposedLine[] = [];
  for (const edge of proposed.edges.values()) {
    const quiet = !isNew(edge, graph.edges.get(edge.id));
    const source = cardOf(edge.sourceId);
    const target = cardOf(edge.targetId);
    if (quiet && !allNew && !arrived.has(source.node.id) && !arrived.has(target.node.id)) continue;
    // Neither end in the layer, or both inside one card of it, and there is nothing to draw.
    if (!source.inLayer && !target.inLayer) continue;
    const [sourceId, targetId] = [source.node.id, target.node.id];
    if (sourceId === targetId && (sourceId !== edge.sourceId || targetId !== edge.targetId)) continue;
    lines.push({ edge, sourceId, targetId, source: source.node, target: target.node, quiet });
  }
  return { ghosts, lines, marks, inside, whole: allNew };
}

const sameList = <T>(a: readonly T[], b: readonly T[], same: (a: T, b: T) => boolean) =>
  a.length === b.length && a.every((item, i) => same(item, b[i]!));

const sameGhost = (a: Ghost, b: Ghost) =>
  a.node === b.node &&
  a.kind === b.kind &&
  a.inside === b.inside &&
  a.position.x === b.position.x &&
  a.position.y === b.position.y;

const sameLine = (a: ProposedLine, b: ProposedLine) =>
  a.edge === b.edge && a.sourceId === b.sourceId && a.targetId === b.targetId && a.quiet === b.quiet;

const sameEntries = <T>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>) =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

const same = (a: Overlay, b: Overlay) =>
  a.whole === b.whole &&
  sameList(a.ghosts, b.ghosts, sameGhost) &&
  sameList(a.lines, b.lines, sameLine) &&
  sameEntries(a.marks, b.marks) &&
  sameEntries(a.inside, b.inside);

interface Kept {
  graph: Graph;
  proposed: Graph;
  places: ReadonlyMap<string, Point>;
  overlay: Overlay;
}

// One layer is on screen at a time.
let kept: (Kept & { layer: LayerId }) | undefined;

/**
 * What the layer is to have drawn over it, the same object for as long as it says the same.
 *
 * @param graph The model as it is, and `proposed` as it would be, which is `graph` itself where nothing is proposed.
 * @param places Where the nodes without a position were put.
 */
export function overlayOf(
  graph: Graph,
  proposed: Graph,
  layer: LayerId,
  places: ReadonlyMap<string, Point>,
): Overlay {
  if (graph === proposed) return NOTHING;
  if (kept?.layer === layer && kept.graph === graph && kept.proposed === proposed && kept.places === places) {
    return kept.overlay;
  }
  let overlay = workOut(graph, proposed, layer, places);
  if (kept?.layer === layer && same(kept.overlay, overlay)) overlay = kept.overlay;
  kept = { graph, proposed, layer, places, overlay };
  return overlay;
}

/** A card that the proposal draws. */
export interface ProposedCard {
  /** The node's own, unless the card of that node is drawn too. */
  id: string;
  node: GraphNode;
  /** "outside" stands in, as a stand-in does, for what a proposed connection leads to. */
  kind: "added" | "moved" | "outside";
  box: Rect;
  inside: number | undefined;
  /** A stand-in that only connections there already are lead to. */
  quiet?: boolean;
}

export interface Drawn {
  cards: readonly ProposedCard[];
  lines: readonly DrawnLine[];
}

export interface DrawnLine {
  /** The connection's own, unless a drawn line goes by it. */
  id: string;
  /** The ids of the cards it ends at, proposed or not. */
  sourceId: string;
  targetId: string;
  /** The connection, and the nodes of those cards. */
  line: ProposedLine;
}

// From a layer's contents to a column of what stands outside it, as core's drawing/standIns.ts has it.
const BESIDE = 160;

const PREFIX = "proposed:";

/**
 * Where the overlay goes over the layer as it is drawn, none of which it moves.
 *
 * @param view The layer as it is drawn, and `boxes` where its cards are.
 * @param hidden The types of connection not drawn, which those there already are stay so.
 */
export function drawnOver(
  overlay: Overlay,
  view: LayerView,
  boxes: ReadonlyMap<string, Rect>,
  hidden: ReadonlySet<string> = new Set(),
): Drawn {
  const present = new Set([...view.nodes, ...view.standIns].map(({ id }) => id));
  const cards: ProposedCard[] = [];
  const at = new Map<string, Rect>(boxes);
  /** The card that a line to a node ends at, by the node's id. */
  const ends = new Map<string, string>();
  for (const { node, kind, position, inside } of overlay.ghosts) {
    const id = present.has(node.id) ? PREFIX + node.id : node.id;
    const box = { ...position, width: node.width, height: node.height };
    cards.push({ id, node, kind, box, inside });
    at.set(id, box);
    ends.set(node.id, id);
  }

  const behind = new Map(view.more.flatMap((card) => card.nodes.map(({ id }) => [id, card.id] as const)));
  let [left, right] = [Infinity, -Infinity];
  const contents = [...view.nodes.map(({ id }) => id), ...cards.map(({ id }) => id)];
  for (const id of contents) {
    const box = at.get(id)!;
    left = Math.min(left, box.x);
    right = Math.max(right, box.x + box.width);
  }
  if (contents.length === 0) [left, right] = [0, DEFAULT_NODE_SIZE.width];

  /** Puts a stand-in beside the layer, level with what it connects to, clear of every card. */
  function standIn(node: GraphNode, leadsIn: boolean, other: Rect | undefined): string {
    const x = leadsIn ? left - BESIDE - STAND_IN.width : right + BESIDE;
    const middle = other ? other.y + other.height / 2 : STAND_IN.height / 2;
    const wanted = { x: Math.round(x / SNAP) * SNAP, y: snap(middle - STAND_IN.height / 2) };
    const box = { ...freeSpot(wanted, STAND_IN, [...at.values()]), ...STAND_IN };
    const id = node.id;
    cards.push({ id, node, kind: "outside", box, inside: undefined, quiet: true });
    at.set(id, box);
    ends.set(node.id, id);
    return id;
  }

  const drawn = new Set(view.lines.map(({ id }) => id));
  const known = (id: string) => ends.get(id) ?? (present.has(id) ? id : behind.get(id));
  // The new ones first: what stands in for one of theirs is then in view for the others.
  const inTurn = [...overlay.lines].sort((a, b) => Number(a.quiet) - Number(b.quiet));
  const lines = inTurn.flatMap((line): DrawnLine[] => {
    const { edge, source, target, quiet } = line;
    // In a layer there is, one that was there already is drawn only between what is in view.
    if (quiet && (hidden.has(edge.type) || (!overlay.whole && !(known(source.id) && known(target.id))))) return [];
    // Each end that is not on the canvas is outside the layer, and leads in if the line starts at it.
    const sourceId = known(source.id) ?? standIn(source, true, at.get(known(target.id) ?? ""));
    const targetId = known(target.id) ?? standIn(target, false, at.get(sourceId));
    if (!quiet) for (const card of cards) if (card.id === sourceId || card.id === targetId) card.quiet = false;
    return [{ id: drawn.has(edge.id) ? PREFIX + edge.id : edge.id, sourceId, targetId, line }];
  });
  return { cards, lines };
}
