// Which of two nodes comes first as they are drawn, also where they are in different layers.
import type { Graph, GraphNode, LayerId } from "@strata/core";
import type { Point } from "../actions.ts";
import { placesOf, positionOf } from "./places.ts";

/** Where each node is drawn, as one point for each layer from the top down to it. */
export function positions(graph: Graph): (node: GraphNode) => Point[] {
  let layers: Map<LayerId, GraphNode[]> | undefined;
  const places = new Map<LayerId, ReadonlyMap<string, Point>>();
  const inLayer = (layer: LayerId) => {
    if (!layers) {
      layers = new Map();
      for (const node of graph.nodes.values()) {
        const siblings = layers.get(node.parentId);
        if (siblings) siblings.push(node);
        else layers.set(node.parentId, [node]);
      }
    }
    let found = places.get(layer);
    if (!found) places.set(layer, (found = placesOf(layers.get(layer) ?? [], new Map())));
    return found;
  };
  const known = new Map<string, Point>();
  return (node) => {
    const way: Point[] = [];
    for (let at: GraphNode | undefined = node; at; at = at.parentId === null ? undefined : graph.nodes.get(at.parentId)) {
      // Only a node with no place of its own needs to know where the others are.
      const unplaced = at.x === null || at.y === null;
      way.unshift(positionOf(at, unplaced ? inLayer(at.parentId) : known));
    }
    return way;
  };
}

/** Top to bottom and then left to right, in the first layer where the two are apart. */
export function compare(a: readonly Point[], b: readonly Point[]): { order: number; along: "y" | "x" | undefined } {
  for (const [level, one] of a.entries()) {
    const other = b[level];
    if (!other) break;
    if (one.y !== other.y) return { order: one.y - other.y, along: "y" };
    if (one.x !== other.x) return { order: one.x - other.x, along: "x" };
  }
  return { order: a.length - b.length, along: undefined };
}
