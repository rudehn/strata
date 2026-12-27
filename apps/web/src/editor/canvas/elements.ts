// The model as React Flow draws it.
import { DEFAULT_NODE_SIZE, lineLook, positionOf } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, LayerLine, LayerView, Look, MoreCard, MoreId, Point, Rect } from "@strata/core";
import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import { fanOut, STRAIGHT, STAND_IN } from "@strata/core/drawing";
import type { Route, Routes } from "@strata/core/drawing";
import { nameOf } from "../actions.ts";
import { ranksOf } from "../ranks.ts";
import type { Selection } from "../store.ts";
import { descriptionOf } from "./description.ts";
import type { Label } from "./labels.ts";
import { lineText } from "./lineWords.ts";
import type { LineText } from "./lineWords.ts";
import type { Mark, ProposedCard } from "./proposed.ts";

// Far enough out to see all of a model at the size limit.
export const MIN_ZOOM = 0.02;

/** A node of the layer, a stand-in for one outside it, the card for those left out on one side, or what is proposed. */
export type CardNode = Node<
  {
    inside?: number;
    proposedInside?: number;
    count?: number;
    mark?: Mark;
    out?: boolean;
    /** It is a card for outside whose details the panel shows. */
    looked?: boolean;
    /** Its ends are round, for its lines to meet. Kept by what stands in for it once it is out of view. */
    round?: boolean;
    ghost?: ProposedCard & { added: boolean };
  },
  "card" | "standIn" | "more" | "away" | "ghost"
>;
export type LineData = Pick<LineText, "words" | "from" | "to"> & {
  offset: number;
  look: Look | "double";
  /** Only some of the connections it draws are selected: it is marked, and is not itself selected. */
  holds?: boolean;
  /** What a proposal would do to it, "added" being a line that only the proposal draws. */
  mark?: Mark | "added";
  /** It is drawn only for a proposal, and takes no pointer. */
  proposed?: boolean;
  /** Absent for a line that is straight and whole. */
  route?: Route;
  label?: Label;
};
export type LineEdge = Edge<LineData, "line">;

/** Where each node of the layer is when nothing is being moved. */
export function boxesOf(nodes: readonly GraphNode[], places: ReadonlyMap<string, Point>): Map<string, Rect> {
  return new Map(nodes.map((node) => [node.id, boxOf(node, positionOf(node, places))]));
}

// The same object for a node where it was, which is what lines and names are kept by.
const boxed = new WeakMap<GraphNode, Rect>();

function boxOf(node: GraphNode, { x, y }: Point): Rect {
  let box = boxed.get(node);
  if (box?.x !== x || box.y !== y) boxed.set(node, (box = { x, y, width: node.width, height: node.height }));
  return box;
}

const HANDLE = 10;
export const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left] as const;

/** Told to React Flow rather than measured by it, so that edges to nodes it has not drawn are drawn too. */
function handlesOf({ width, height }: { width: number; height: number }) {
  const at = {
    top: [width / 2, 0],
    right: [width, height / 2],
    bottom: [width / 2, height],
    left: [0, height / 2],
  };
  return SIDES.map((side) => {
    const [x, y] = at[side] as [number, number];
    const box = { x: x - HANDLE / 2, y: y - HANDLE / 2, width: HANDLE, height: HANDLE };
    return { ...box, id: side, type: "source" as const, position: side };
  });
}

const cards = new WeakMap<GraphNode | MoreCard, CardNode>();

interface Drawn {
  type: "card" | "standIn" | "more";
  label: string;
  size: { width: number; height: number };
  position: Point;
  selected: boolean;
  /** Its name is being typed or it is being moved, which React Flow marks it by. */
  held: boolean;
  draggable: boolean;
  /** How many nodes are directly inside it, if any. */
  inside?: number;
  /** How many a proposal would put inside it, where there are none now. */
  proposedInside?: number;
  /** How many nodes a "more" card stands for. */
  count?: number;
  mark?: Mark;
  /** It would move out of the layer. */
  out?: boolean;
  looked?: boolean;
}

/** The same object for a card that is drawn as before, so that React Flow leaves it alone. */
function card(of: GraphNode | MoreCard, drawn: Drawn): CardNode {
  const { type, label, size, position, selected, held, draggable, inside, proposedInside, count, mark, out, looked } = drawn;
  const last = cards.get(of);
  if (
    last &&
    last.type === type &&
    last.ariaLabel === label &&
    last.selected === selected &&
    last.dragging === held &&
    last.draggable === draggable &&
    last.data.inside === inside &&
    last.data.proposedInside === proposedInside &&
    last.data.count === count &&
    last.data.mark === mark &&
    last.data.out === out &&
    last.data.looked === looked &&
    last.position.x === position.x &&
    last.position.y === position.y
  ) {
    return last;
  }
  const { width, height } = size;
  const next: CardNode = {
    id: of.id,
    type,
    data: { inside, proposedInside, count, mark, out, looked, round: type !== "card" },
    position,
    selected,
    dragging: held,
    draggable,
    width,
    height,
    measured: { width, height },
    handles: handlesOf(size),
    ariaLabel: label,
    // What is outside is not part of the selection, and React Flow would otherwise let the pointer through it.
    ...(type !== "card" && { selectable: false, style: { pointerEvents: "all" as const } }),
  };
  cards.set(of, next);
  return next;
}

/** How many nodes are directly inside each of these that has any, leaving out the one that is open. */
export function insideEach(nodes: Graph["nodes"], of: readonly GraphNode[], open: string | null): Map<string, number> {
  const asked = new Set(of.map(({ id }) => id));
  if (open !== null) asked.delete(open);
  const counts = new Map<string, number>();
  if (asked.size === 0) return counts;
  for (const { parentId } of nodes.values()) {
    if (parentId !== null && asked.has(parentId)) counts.set(parentId, (counts.get(parentId) ?? 0) + 1);
  }
  return counts;
}

/** What a card is called: its name, its type when it has one, and then what else is to be said. */
const labelOf = (node: GraphNode, more: string | undefined) =>
  [nameOf(node), node.type, more].filter(Boolean).join(", ");

/** With its description, where the card is tall enough to show that. */
function cardLabel(node: GraphNode, more: string | undefined): string {
  const description = node.height > DEFAULT_NODE_SIZE.height ? descriptionOf(node) : "";
  return description ? `${labelOf(node, more)}. ${description}` : labelOf(node, more);
}

export interface CardState {
  selection: Selection;
  places: ReadonlyMap<string, Point>;
  /** What the panel lists, if that is what is behind a "more" card. */
  listing: MoreId | "own" | null;
  /** The node outside whose details the panel shows. */
  looking: string | null;
  /** How many nodes are directly inside each node outside that has any. */
  outsideInside: ReadonlyMap<string, number>;
  /** Where the stand-ins and "more" cards are. */
  standIns: ReadonlyMap<string, Point>;
  /** The open node, which stand-ins are outside. */
  open: GraphNode | undefined;
  moving: ReadonlyMap<string, Point>;
  naming: string | null;
  /** On a touch screen a swipe that starts on a node is meant for the view, unless the node has been picked first. */
  onlySelectedDrag: boolean;
  /** Where the cards are saved, during a preview that draws them elsewhere: the order they go in stays that one. */
  saved?: ReadonlyMap<string, Point>;
  /** What a proposal would do to the nodes, and which of them it draws a copy of here. */
  proposed?: { marks: ReadonlyMap<string, Mark>; copied: ReadonlySet<string>; inside: ReadonlyMap<string, number> };
}

/** What is said of a node that a proposal would do something to. */
function marked(mark: Mark | undefined, copied: boolean): string | undefined {
  if (mark === "removed") return "proposed to be removed";
  if (mark === "moved") return copied ? "proposed to move" : "proposed to move out of this layer";
  return mark && "proposed to change";
}

/** Down, then across: the order Tab goes in. */
export const inReadingOrder = (a: { position: Point; id: string }, b: { position: Point; id: string }) =>
  a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : 1);

/** In reading order, which is the order Tab goes in: down, then across, by where each card is when nothing moves. */
export function cardsOf(view: LayerView, state: CardState): CardNode[] {
  const { selection, places, standIns, open, moving, naming, onlySelectedDrag, listing, looking, proposed } = state;
  const { outsideInside, saved } = state;
  const markOf = (id: string) => {
    const mark = proposed?.marks.get(id);
    return { mark, said: marked(mark, proposed?.copied.has(id) ?? false) };
  };
  const outside = `outside ${open ? nameOf(open) : "this node"}`;
  const still = { held: false, draggable: false, size: STAND_IN };
  const at = (id: string) => standIns.get(id) ?? { x: 0, y: 0 };
  return [
    ...view.nodes.map((node) => ({ id: node.id, place: positionOf(node, places), node })),
    ...view.standIns.map((standIn) => ({ id: standIn.id, place: at(standIn.id), standIn })),
    ...view.more.map((more) => ({ id: more.id, place: at(more.id), more })),
  ]
    // By where each is saved: a card moved within the page as it slides there would not slide.
    .sort((a, b) => {
      const [from, to] = [saved?.get(a.id) ?? a.place, saved?.get(b.id) ?? b.place];
      return from.y - to.y || from.x - to.x || (a.id < b.id ? -1 : 1);
    })
    .map((item) => {
      const { place: position } = item;
      if ("standIn" in item) {
        const { mark } = markOf(item.id);
        // Not in this layer, so it cannot move out of it.
        const said = marked(mark, true);
        const inside = outsideInside.get(item.id);
        const where = item.id === open?.id ? "the open node" : outside;
        const label = labelOf(item.standIn, [inside && `${inside} inside`, where, said].filter(Boolean).join(", "));
        const looked = looking === item.id;
        return card(item.standIn, { ...still, type: "standIn", selected: false, label, position, mark, inside, looked });
      }
      if ("more" in item) {
        const count = item.more.nodes.length;
        const selected = listing === item.id;
        return card(item.more, { ...still, type: "more", count, selected, label: `${count} more, ${outside}`, position });
      }
      const { node } = item;
      const selected = selection.nodes.has(node.id);
      const inside = view.inside.get(node.id);
      const { mark, said } = markOf(node.id);
      const proposedInside = proposed?.inside.get(node.id);
      const holds = inside ? `${inside} inside` : proposedInside && `${proposedInside} proposed inside`;
      return card(node, {
        type: "card",
        label: cardLabel(node, [holds, said].filter(Boolean).join(", ")),
        proposedInside,
        mark,
        out: mark === "moved" && !proposed?.copied.has(node.id),
        size: node,
        inside,
        position: moving.get(node.id) ?? position,
        selected,
        held: naming === node.id || moving.has(node.id),
        draggable: !onlySelectedDrag || selected,
      });
    });
}

// Kept by a line's first edge, which outlasts the working out of the view.
const lines = new WeakMap<GraphEdge, LineEdge>();
// Kept for as long as the lines are the same ones, which they are through anything done to nodes alone.
const fanned = new WeakMap<LayerView["lines"], Map<string, number>>();

function offsetsOf(lines: LayerView["lines"]): Map<string, number> {
  let offsets = fanned.get(lines);
  if (!offsets) fanned.set(lines, (offsets = fanOut(lines)));
  return offsets;
}

/** What is remembered of the lines of one model, which must not be taken for those of another. */
interface Kept {
  named?: { nodes: Graph["nodes"]; same: object };
  drawn?: { lines: LayerView["lines"]; names: object; selected: Selection["edges"]; edges: LineEdge[] };
}

const models = new WeakMap<object, Kept>();

/**
 * The same object for as long as no node there was is called or kept otherwise. What lines say goes by that, which
 * moving a node leaves as it was.
 */
function namesOf(kept: Kept, nodes: Graph["nodes"]): object {
  const { named } = kept;
  if (named?.nodes === nodes) return named.same;
  let same = named !== undefined;
  if (named) {
    for (const [id, node] of nodes) {
      const was = named.nodes.get(id);
      if (was && was !== node && (was.name !== node.name || was.type !== node.type || was.parentId !== node.parentId)) {
        same = false;
        break;
      }
    }
  }
  kept.named = { nodes, same: same ? named!.same : {} };
  return kept.named.same;
}

// Kept by a line's first edge, as the lines themselves are made anew with every node that comes or goes.
const texts = new WeakMap<GraphEdge, { names: object; line: LayerLine; more: (MoreCard | undefined)[]; text: LineText }>();

const NONE: (MoreCard | undefined)[] = [];

const sameLine = (a: LayerLine, b: LayerLine) =>
  a === b ||
  (a.sourceId === b.sourceId &&
    a.targetId === b.targetId &&
    a.edges.length === b.edges.length &&
    a.edges.every((edge, i) => edge === b.edges[i]));

function textOf(graph: Graph, names: object, line: LayerLine, view: LayerView): LineText {
  const [first] = line.edges as [GraphEdge, ...GraphEdge[]];
  // What a "more" card stands for is part of what is said of a line that ends at one.
  const more =
    view.more.length === 0 ? NONE : [line.sourceId, line.targetId].map((end) => view.more.find(({ id }) => id === end));
  let kept = texts.get(first);
  if (kept?.names !== names || !sameLine(kept.line, line) || kept.more.some((card, i) => card !== more[i])) {
    texts.set(first, (kept = { names, line, more, text: lineText(graph, line, view.more) }));
  }
  return kept.text;
}

const saysTheSame = (a: LineData, b: LineText) =>
  a.from === b.from &&
  a.to === b.to &&
  a.words.main === b.words.main &&
  a.words.ends === b.words.ends &&
  a.words.named === b.words.named &&
  a.words.whole.main === b.words.whole.main &&
  a.words.whole.ends === b.words.whole.ends;

const sameLook = (a: Look | "double", b: Look | "double") =>
  a === b || (a !== "double" && b !== "double" && a.color === b.color && a.pattern === b.pattern);

/** Whether a line is drawn selected: all it stands for is. */
export const isSelected = ({ edges }: LayerLine, selection: Selection) =>
  edges.every(({ id }) => selection.edges.has(id));

/**
 * The selected connections that stay selected as the view changes: those still drawn, without those of any line that
 * takes in a line that was drawn selected and is not so itself, which would otherwise be deleted unseen. A connection
 * that is all that is selected stays while it is drawn, as the panel shows that very one, and may be being typed in.
 */
export function keptEdges(before: LayerView, now: LayerView, selection: Selection): string[] {
  const { nodes, edges: selected } = selection;
  if (selected.size === 0) return [];
  const drawnOf = (lines: LayerView["lines"]) =>
    lines.flatMap(({ edges }) => edges.flatMap(({ id }) => (selected.has(id) ? [id] : [])));
  if (selected.size === 1 && nodes.size === 0) return drawnOf(now.lines);
  const marked = new Set(
    before.lines.filter((line) => isSelected(line, selection)).flatMap(({ edges }) => edges.map(({ id }) => id)),
  );
  return drawnOf(
    now.lines.filter((line) => isSelected(line, selection) || !line.edges.some(({ id }) => marked.has(id))),
  );
}

/**
 * The same array while no line, nothing it says, no line's look and no line's being selected has changed.
 *
 * @param model Each model that is open has its own, by which what is kept of it is found.
 */
export function linesOf(graph: Graph, view: LayerView, selection: Selection, model: object): LineEdge[] {
  let kept = models.get(model);
  if (!kept) models.set(model, (kept = {}));
  const names = namesOf(kept, graph.nodes);
  const selected = selection.edges;
  const { drawn } = kept;
  // No connection selected is the same however often it is said.
  const picked = drawn && (drawn.selected === selected || (drawn.selected.size === 0 && selected.size === 0));
  // Looks go by the whole model's connections, and the lines are new ones whenever any of those is.
  if (drawn && drawn.lines === view.lines && drawn.names === names && picked) return drawn.edges;
  kept.drawn = { lines: view.lines, names, selected, edges: makeLines(graph, names, view, selection) };
  return kept.drawn.edges;
}

function makeLines(graph: Graph, names: object, view: LayerView, selection: Selection): LineEdge[] {
  const offsets = offsetsOf(view.lines);
  const ranks = ranksOf(graph.edges);
  return view.lines.map((line) => {
    const { id, sourceId, targetId, edges } = line;
    const [first] = edges as [GraphEdge, ...GraphEdge[]];
    const text = textOf(graph, names, line, view);
    const offset = offsets.get(id)!;
    const selected = isSelected(line, selection);
    const holds = !selected && edges.some(({ id }) => selection.edges.has(id));
    const look = lineLook(edges, ranks);
    const last = lines.get(first);
    const same = last !== undefined && saysTheSame(last.data!, text);
    if (
      same &&
      last.id === id &&
      last.source === sourceId &&
      last.target === targetId &&
      last.selected === selected &&
      last.data!.holds === holds &&
      last.data!.offset === offset &&
      sameLook(last.data!.look, look) &&
      last.ariaLabel === text.spoken
    ) {
      return last;
    }
    // The words stay the same object for as long as they say the same, which names are placed by.
    const { words, from, to } = same ? last.data! : text;
    const next: LineEdge = {
      id,
      type: "line",
      source: sourceId,
      target: targetId,
      selected,
      data: { words, from, to, offset, look, holds },
      ariaLabel: text.spoken,
      // In place of React Flow's word for it, which is read out.
      domAttributes: { "aria-roledescription": "connection" },
      interactionWidth: 16,
    };
    lines.set(first, next);
    return next;
  });
}
const placed = new WeakMap<LineEdge, LineEdge>();

/** The edges with how each line gets past cards, and where its name goes. */
export function place(
  edges: LineEdge[],
  routes: Pick<Routes, "get">,
  labels: ReadonlyMap<string, Label>,
): LineEdge[] {
  return edges.map((edge) => {
    const label = labels.get(edge.id);
    const found = routes.get(edge.id);
    const route = found === STRAIGHT ? undefined : found;
    if (!label && !route) return edge;
    const last = placed.get(edge);
    const was = last?.data!.label;
    if (
      last &&
      last.data!.route === route &&
      was?.x === label?.x &&
      was?.y === label?.y &&
      was?.width === label?.width &&
      was?.lines === label?.lines &&
      was?.ends === label?.ends
    ) {
      return last;
    }
    const next = { ...edge, data: { ...edge.data!, route, label } };
    placed.set(edge, next);
    return next;
  });
}

const ghosts = new WeakMap<GraphNode, CardNode>();

const GHOST_SAYS = { added: "proposed to be added", moved: "where it is proposed to move" };

/**
 * The cards of what is proposed, which take no pointer, selection or drag, and have the keyboard only by the button that
 * opens one.
 *
 * @param added Whether the model has no such node yet.
 */
export function ghostCards(
  cards: readonly ProposedCard[],
  added: (node: GraphNode) => boolean,
  open: GraphNode | undefined,
): CardNode[] {
  return cards.map((drawn) => {
    const { id, node, kind, box, inside } = drawn;
    const isNew = added(node);
    const outside = `outside ${open ? nameOf(open) : "this node"}`;
    const why = isNew ? GHOST_SAYS.added : !drawn.quiet && "for a proposed connection";
    const said =
      kind === "outside"
        ? [outside, why].filter(Boolean).join(", ")
        : [inside ? `${inside} inside` : undefined, GHOST_SAYS[kind]].filter(Boolean).join(", ");
    const label = kind === "outside" ? labelOf(node, said) : cardLabel(node, said);
    const last = ghosts.get(node);
    const was = last?.data.ghost;
    if (
      was?.id === id &&
      was.kind === kind &&
      was.inside === inside &&
      was.added === isNew &&
      was.box.x === box.x &&
      was.box.y === box.y &&
      last!.ariaLabel === label
    ) {
      return last!;
    }
    const size = { width: box.width, height: box.height };
    const next: CardNode = {
      id,
      type: "ghost",
      data: { ghost: { ...drawn, added: isNew }, round: kind === "outside" },
      position: { x: box.x, y: box.y },
      ...size,
      measured: size,
      handles: handlesOf(size),
      selectable: false,
      draggable: false,
      focusable: false,
      connectable: false,
      style: { pointerEvents: "none" },
      ariaLabel: label,
      // Without one, a card that takes no focus is given no role, and may then not be named.
      ariaRole: "group",
    };
    ghosts.set(node, next);
    return next;
  });
}
