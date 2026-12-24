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
  return { id: id(n), sourceId: id(source), targetId: id(target), type: "", name: "", color: null, pattern: null, properties: {}, ...fields };
}

export const addNode = (n: number, fields?: Partial<GraphNode>): Operation => ({ op: "addNode", node: node(n, fields) });

export const addEdge = (n: number, source: number, target: number, fields?: Partial<GraphEdge>): Operation => ({
  op: "addEdge",
  edge: edge(n, source, target, fields),
});

// Declared here alone, as core itself is written for a browser as much as for a server and knows of neither.
declare const process: { cpuUsage(): { user: number; system: number } };

/**
 * The processor time, in milliseconds, of the quickest of five runs. Time on the clock would count the waiting on a
 * computer that is busy with something else.
 */
export function quickest(run: () => void): number {
  const times = Array.from({ length: 5 }, () => {
    const before = process.cpuUsage();
    run();
    const { user, system } = process.cpuUsage();
    return (user - before.user + system - before.system) / 1000;
  });
  return Math.min(...times);
}
