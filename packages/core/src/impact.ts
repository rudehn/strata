import type { Graph, GraphEdge, GraphNode } from "./schema.ts";

/**
 * Which nodes are inside each node, and which edges touch it.
 * Whoever changes the graph it was built from reports each change here.
 */
export class GraphIndex {
  readonly #contents = new Map<string, Set<string>>();
  readonly #edges = new Map<string, Set<string>>();

  constructor(graph: Graph) {
    for (const node of graph.nodes.values()) this.nodeChanged(null, node);
    for (const edge of graph.edges.values()) this.edgeChanged(null, edge);
  }

  nodeChanged(before: GraphNode | null, after: GraphNode | null): void {
    if (before?.parentId) this.#contents.get(before.parentId)?.delete(before.id);
    if (after?.parentId) addTo(this.#contents, after.parentId, after.id);
  }

  edgeChanged(before: GraphEdge | null, after: GraphEdge | null): void {
    if (before) {
      this.#edges.get(before.sourceId)?.delete(before.id);
      this.#edges.get(before.targetId)?.delete(before.id);
    }
    if (after) {
      addTo(this.#edges, after.sourceId, after.id);
      addTo(this.#edges, after.targetId, after.id);
    }
  }

  /**
   * Everything that goes when these nodes are deleted.
   * A node is listed before anything inside it, unless it was asked for itself.
   * @param stays Nodes that are moved away first, which therefore do not go with their container.
   */
  removalOf(nodeIds: Iterable<string>, stays?: ReadonlySet<string>): { nodes: Set<string>; edges: Set<string> } {
    const nodes = new Set(nodeIds);
    const edges = new Set<string>();
    // A set's iterator also visits what is added while it runs, which walks every depth.
    for (const nodeId of nodes) {
      for (const child of this.#contents.get(nodeId) ?? []) {
        if (!stays?.has(child)) nodes.add(child);
      }
      for (const edge of this.#edges.get(nodeId) ?? []) edges.add(edge);
    }
    return { nodes, edges };
  }
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

export function deletionImpact(graph: Graph, nodeIds: string[]): { containedNodes: number; edges: number } {
  const selected = new Set(nodeIds.filter((nodeId) => graph.nodes.has(nodeId)));
  const removal = new GraphIndex(graph).removalOf(selected);
  return { containedNodes: removal.nodes.size - selected.size, edges: removal.edges.size };
}
