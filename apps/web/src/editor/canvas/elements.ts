// The model as React Flow draws it.
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { Position } from "@xyflow/react";
import type { Edge, Node } from "@xyflow/react";
import { nameOf } from "../actions.ts";
import type { Point } from "../actions.ts";
import type { Selection } from "../store.ts";
import { fanOut } from "./edgePaths.ts";

export const SNAP = 8;

export type CardNode = Node<Record<string, never>, "card">;
export type LineEdge = Edge<{ name: string; offset: number }, "line">;

/** Version 1 shows the top of the model only. */
export const shown = (graph: Graph) => [...graph.nodes.values()].filter((node) => node.parentId === null);

const COLUMN = 240;
const ROW = 112;

/**
 * Where to draw the nodes that have no position: in a block below the others. A node keeps the place it was first
 * given, in `known`, so that moving one does not move the rest.
 */
export function placesOf(graph: Graph, known: Map<string, Point>): ReadonlyMap<string, Point> {
  const nodes = shown(graph);
  const lost = nodes.filter((node) => (node.x === null || node.y === null) && !known.has(node.id));
  if (lost.length === 0) return known;
  const taken = [
    ...nodes.flatMap(({ x, y, height }) => (x === null || y === null ? [] : [{ x, bottom: y + height }])),
    ...[...known.values()].map(({ x, y }) => ({ x, bottom: y + ROW })),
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

const HANDLE = 10;
export const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left] as const;

/** Told to React Flow rather than measured by it, so that edges to nodes it has not drawn are drawn too. */
function handlesOf({ width, height }: GraphNode) {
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

/** The same object for a node that is drawn as before, so that React Flow leaves it alone. */
function card(node: GraphNode, position: Point, selected: boolean): CardNode {
  const last = cards.get(node);
  if (last && last.selected === selected && last.position.x === position.x && last.position.y === position.y) {
    return last;
  }
  const { id, width, height, type } = node;
  const next: CardNode = {
    id,
    type: "card",
    data: {},
    position,
    selected,
    width,
    height,
    measured: { width, height },
    handles: handlesOf(node),
    ariaLabel: `${nameOf(node)}, ${type || "no type"}`,
  };
  cards.set(node, next);
  return next;
}

export function cardsOf(
  graph: Graph,
  selection: Selection,
  places: ReadonlyMap<string, Point>,
  moving: ReadonlyMap<string, Point>,
): CardNode[] {
  return shown(graph).map((node) =>
    card(node, moving.get(node.id) ?? positionOf(node, places), selection.nodes.has(node.id)),
  );
}

const lines = new WeakMap<GraphEdge, LineEdge>();

export function linesOf(graph: Graph, selection: Selection): LineEdge[] {
  const edges = [...graph.edges.values()].filter(
    ({ sourceId, targetId }) =>
      graph.nodes.get(sourceId)?.parentId === null && graph.nodes.get(targetId)?.parentId === null,
  );
  const offsets = fanOut(edges);
  return edges.map((edge) => {
    const { id, sourceId, targetId, name } = edge;
    const offset = offsets.get(id)!;
    const selected = selection.edges.has(id);
    const ends = `${nameOf(graph.nodes.get(sourceId))} to ${nameOf(graph.nodes.get(targetId))}`;
    const ariaLabel = `Connection from ${ends}${name ? `: ${name}` : ""}`;
    const last = lines.get(edge);
    if (last && last.selected === selected && last.data!.offset === offset && last.ariaLabel === ariaLabel) return last;
    const next: LineEdge = {
      id,
      type: "line",
      source: sourceId,
      target: targetId,
      selected,
      data: { name, offset },
      ariaLabel,
      interactionWidth: 16,
    };
    lines.set(edge, next);
    return next;
  });
}
