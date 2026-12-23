// Where each node of a layer is drawn, also one that has no position of its own.
import type { GraphNode } from "@strata/core";
import type { Point } from "../actions.ts";

export const SNAP = 8;

export const snap = (value: number) => Math.round(value / SNAP) * SNAP;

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
