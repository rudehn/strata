import { applyBatch } from "./index.ts";
import type { Graph, GraphEdge, GraphNode, Operation } from "./index.ts";

/** Applies a batch that the test expects to succeed. */
export function applied(graph: Graph, operations: Operation[]) {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

/** A made-up but valid id, stable for a given number. */
export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function node(n: number, fields: Partial<GraphNode> = {}): GraphNode {
  return {
    id: id(n),
    parentId: null,
    type: "service",
    name: `Node ${n}`,
    description: "",
    properties: {},
    x: 0,
    y: 0,
    width: 184,
    height: 64,
    ...fields,
  };
}

export function edge(n: number, source: number, target: number, fields: Partial<GraphEdge> = {}): GraphEdge {
  return { id: id(n), sourceId: id(source), targetId: id(target), type: "", name: "", properties: {}, ...fields };
}

export const addNode = (n: number, fields?: Partial<GraphNode>): Operation => ({ op: "addNode", node: node(n, fields) });

export const addEdge = (n: number, source: number, target: number, fields?: Partial<GraphEdge>): Operation => ({
  op: "addEdge",
  edge: edge(n, source, target, fields),
});

/** How long the fastest of five runs takes, in milliseconds: a computer that is busy slows some of them. */
export function quickest(run: () => void): number {
  const times = Array.from({ length: 5 }, () => {
    const start = Date.now();
    run();
    return Date.now() - start;
  });
  return Math.min(...times);
}
