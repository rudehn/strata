// What the editor needs of graphs beyond what core does with them.
import { sameValue } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, ModelDocument } from "@strata/core";

export function graphOf({ name, description, nodes, edges }: ModelDocument): Graph {
  return {
    name,
    description,
    nodes: new Map(nodes.map((node) => [node.id, node])),
    edges: new Map(edges.map((edge) => [edge.id, edge])),
  };
}

function sameRecord<T extends GraphNode | GraphEdge>(a: T, b: T): boolean {
  if (a === b) return true;
  // A record may have gained a field since the one before it was kept, so as many are asked of it.
  const fields = Object.keys(a) as (keyof T & string)[];
  if (fields.length !== Object.keys(b).length) return false;
  return fields.every((field) => {
    if (field !== "properties") return a[field] === b[field];
    const keys = Object.keys(a.properties);
    return (
      keys.length === Object.keys(b.properties).length &&
      keys.every((key) => sameValue(a.properties[key], b.properties[key]))
    );
  });
}

function keepRecords<T extends GraphNode | GraphEdge>(
  previous: ReadonlyMap<string, T>,
  next: ReadonlyMap<string, T>,
): ReadonlyMap<string, T> {
  let same = previous.size === next.size;
  const kept = new Map<string, T>();
  for (const [id, record] of next) {
    const before = previous.get(id);
    const keep = before && sameRecord(before, record) ? before : record;
    same &&= keep === before;
    kept.set(id, keep);
  }
  return same ? previous : kept;
}

/** The next graph, with every node, edge, map and graph that holds nothing new being the previous one itself. */
export function keepIdentity(previous: Graph, next: Graph): Graph {
  const nodes = keepRecords(previous.nodes, next.nodes);
  const edges = keepRecords(previous.edges, next.edges);
  const { name, description } = next;
  const same =
    nodes === previous.nodes &&
    edges === previous.edges &&
    name === previous.name &&
    description === previous.description;
  return same ? previous : { name, description, nodes, edges };
}

/** A selection without what the graph no longer has: the one given, if it has it all. */
export function pruned<T extends { nodes: ReadonlySet<string>; edges: ReadonlySet<string> }>(
  selection: T,
  graph: Graph,
): T {
  const nodes = [...selection.nodes].filter((id) => graph.nodes.has(id));
  const edges = [...selection.edges].filter((id) => graph.edges.has(id));
  if (nodes.length === selection.nodes.size && edges.length === selection.edges.size) return selection;
  return { ...selection, nodes: new Set(nodes), edges: new Set(edges) };
}
