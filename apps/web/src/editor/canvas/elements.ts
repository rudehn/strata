// The model as React Flow draws it.
import type { Graph, GraphEdge, GraphNode, LayerLine, LayerView } from "@strata/core";
import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import { nameOf } from "../actions.ts";
import type { Point } from "../actions.ts";
import type { Selection } from "../store.ts";
import { fanOut } from "./edgePaths.ts";
import type { Rect } from "./edgePaths.ts";
import type { Label } from "./labels.ts";
import { STAND_IN } from "./standIns.ts";

export const SNAP = 8;

/** A node of the layer, or a stand-in for one outside it. */
export type CardNode = Node<{ inside?: number }, "card" | "standIn">;
export type LineEdge = Edge<{ name: string; offset: number; label?: Label }, "line">;

const COLUMN = 240;
const ROW = 112;

/**
 * Where to draw the nodes that have no position: in a block below the others. A node keeps the place it was first
 * given, in `known`, so that moving one does not move the rest.
 */
export function placesOf(nodes: readonly GraphNode[], known: Map<string, Point>): ReadonlyMap<string, Point> {
  const lost = nodes.filter((node) => (node.x === null || node.y === null) && !known.has(node.id));
  if (lost.length === 0) return known;
  const taken = [
    ...nodes.flatMap(({ x, y, height }) => (x === null || y === null ? [] : [{ x, bottom: y + height }])),
    ...nodes.flatMap(({ id }) => {
      const place = known.get(id);
      return place ? [{ x: place.x, bottom: place.y + ROW }] : [];
    }),
  ];
  const snap = (value: number) => Math.round(value / SNAP) * SNAP;
  const left = taken.length > 0 ? snap(Math.min(...taken.map(({ x }) => x))) : 0;
  const top = taken.length > 0 ? snap(Math.max(...taken.map(({ bottom }) => bottom)) + SNAP * 6) : 0;
  const columns = Math.ceil(Math.sqrt(lost.length));
  for (const [index, { id }] of lost.entries()) {
    known.set(id, { x: left + (index % columns) * COLUMN, y: top + Math.floor(index / columns) * ROW });
  }
  return known;
}

export function positionOf(node: GraphNode, places: ReadonlyMap<string, Point>): Point {
  if (node.x !== null && node.y !== null) return { x: node.x, y: node.y };
  return places.get(node.id) ?? { x: 0, y: 0 };
}

/** Where each node of the layer is when nothing is being moved. */
export function boxesOf(nodes: readonly GraphNode[], places: ReadonlyMap<string, Point>): Map<string, Rect> {
  return new Map(
    nodes.map((node) => [node.id, { ...positionOf(node, places), width: node.width, height: node.height }]),
  );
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

const cards = new WeakMap<GraphNode, CardNode>();

interface Drawn {
  type: "card" | "standIn";
  label: string;
  size: { width: number; height: number };
  position: Point;
  selected: boolean;
  /** Kept drawn although out of view, as React Flow does a node being dragged: a name is being typed, or it is. */
  held: boolean;
  draggable: boolean;
  /** How many nodes are directly inside it, if any. */
  inside?: number;
}

/** The same object for a node that is drawn as before, so that React Flow leaves it alone. */
function card(node: GraphNode, drawn: Drawn): CardNode {
  const { type, label, size, position, selected, held, draggable, inside } = drawn;
  const last = cards.get(node);
  if (
    last &&
    last.type === type &&
    last.ariaLabel === label &&
    last.selected === selected &&
    last.dragging === held &&
    last.draggable === draggable &&
    last.data.inside === inside &&
    last.position.x === position.x &&
    last.position.y === position.y
  ) {
    return last;
  }
  const { width, height } = size;
  const next: CardNode = {
    id: node.id,
    type,
    data: { inside },
    position,
    selected,
    dragging: held,
    draggable,
    width,
    height,
    measured: { width, height },
    handles: handlesOf(size),
    ariaLabel: label,
    // A stand-in is not part of the selection, and React Flow would otherwise let the pointer through it.
    ...(type === "standIn" && { selectable: false, style: { pointerEvents: "all" as const } }),
  };
  cards.set(node, next);
  return next;
}

/** What a card is called: its name, its type when it has one, and then what else is to be said. */
const labelOf = (node: GraphNode, more: string | undefined) =>
  [nameOf(node), node.type, more].filter(Boolean).join(", ");

export interface CardState {
  selection: Selection;
  places: ReadonlyMap<string, Point>;
  /** Where the stand-ins are. */
  standIns: ReadonlyMap<string, Point>;
  /** The open node, which stand-ins are outside. */
  open: GraphNode | undefined;
  moving: ReadonlyMap<string, Point>;
  naming: string | null;
  /** On a touch screen a swipe that starts on a node is meant for the view, unless the node has been picked first. */
  onlySelectedDrag: boolean;
}

/** In reading order, which is the order Tab goes in: down, then across, by where each card is when nothing moves. */
export function cardsOf(view: LayerView, state: CardState): CardNode[] {
  const { selection, places, standIns, open, moving, naming, onlySelectedDrag } = state;
  const outside = `outside ${open ? nameOf(open) : "this node"}`;
  return [
    ...view.nodes.map((node) => ({ node, place: positionOf(node, places), standIn: false })),
    ...view.standIns.map((node) => ({ node, place: standIns.get(node.id) ?? { x: 0, y: 0 }, standIn: true })),
  ]
    .sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x || (a.node.id < b.node.id ? -1 : 1))
    .map(({ node, place, standIn }) => {
      if (standIn) {
        const still = { selected: false, held: false, draggable: false, size: STAND_IN };
        return card(node, { ...still, type: "standIn", label: labelOf(node, node.id === open?.id ? "the open node" : outside), position: place });
      }
      const selected = selection.nodes.has(node.id);
      const inside = view.inside.get(node.id);
      return card(node, {
        type: "card",
        label: labelOf(node, inside ? `${inside} inside` : undefined),
        size: node,
        inside,
        position: moving.get(node.id) ?? place,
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

/** Whether a line is drawn selected: all it stands for is. */
export const isSelected = ({ edges }: LayerLine, selection: Selection) =>
  edges.every(({ id }) => selection.edges.has(id));

export function linesOf(graph: Graph, view: LayerView, selection: Selection): LineEdge[] {
  const offsets = offsetsOf(view.lines);
  return view.lines.map((line) => {
    const { id, sourceId, targetId, edges } = line;
    const [first] = edges as [GraphEdge, ...GraphEdge[]];
    const several = edges.length > 1;
    const name = several ? `${edges.length} connections` : first.name;
    const offset = offsets.get(id)!;
    const selected = isSelected(line, selection);
    const ends = `${nameOf(graph.nodes.get(sourceId))} to ${nameOf(graph.nodes.get(targetId))}`;
    const ariaLabel = several ? `${name} from ${ends}` : `Connection from ${ends}${name ? `: ${name}` : ""}`;
    const last = lines.get(first);
    if (
      last &&
      last.id === id &&
      last.source === sourceId &&
      last.target === targetId &&
      last.selected === selected &&
      last.data!.name === name &&
      last.data!.offset === offset &&
      last.ariaLabel === ariaLabel
    ) {
      return last;
    }
    const next: LineEdge = {
      id,
      type: "line",
      source: sourceId,
      target: targetId,
      selected,
      data: { name, offset },
      ariaLabel,
      // In place of React Flow's word for it, which is read out.
      domAttributes: { "aria-roledescription": "connection" },
      interactionWidth: 16,
    };
    lines.set(first, next);
    return next;
  });
}
const named = new WeakMap<LineEdge, LineEdge>();

/** The edges with where each one's name goes. */
export function labelled(edges: LineEdge[], labels: ReadonlyMap<string, Label>): LineEdge[] {
  return edges.map((edge) => {
    const label = labels.get(edge.id);
    if (!label) return edge;
    const last = named.get(edge);
    const was = last?.data!.label;
    if (was && was.x === label.x && was.y === label.y && was.width === label.width && was.lines === label.lines) {
      return last;
    }
    const next = { ...edge, data: { ...edge.data!, label } };
    named.set(edge, next);
    return next;
  });
}
