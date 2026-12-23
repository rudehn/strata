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
  // Kept, because a list in this order asks for the same ways over and over.
  const ways = new Map<string, Point[]>();
  const wayTo = (node: GraphNode): Point[] => {
    let way = ways.get(node.id);
    if (way) return way;
    const parent = node.parentId === null ? undefined : graph.nodes.get(node.parentId);
    // Only a node with no place of its own needs to know where the others are.
    const unplaced = node.x === null || node.y === null;
    way = [...(parent ? wayTo(parent) : []), positionOf(node, unplaced ? inLayer(node.parentId) : known)];
    ways.set(node.id, way);
    return way;
  };
  return wayTo;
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
