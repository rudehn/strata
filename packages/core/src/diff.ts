// What it takes to make one graph of another.
import { MODEL_FIELDS } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode, Operation, PropertyPatch } from "./schema.ts";
import { sameValue } from "./sameValue.ts";

export interface RecordChanges<T> {
  set?: Partial<Omit<T, "id" | "properties">>;
  properties?: PropertyPatch;
}

/** The fields and properties in which two states of a node or a connection differ, or undefined if in none. */
export function changesTo<T extends GraphNode | GraphEdge>(before: T, after: T): RecordChanges<T> | undefined {
  if (before === after) return undefined;
  const set = Object.entries(after).filter(
    ([field, value]) => field !== "properties" && value !== before[field as keyof T],
  );
  const keys = new Set([...Object.keys(before.properties), ...Object.keys(after.properties)]);
  const properties = [...keys].flatMap((key) => {
    const [was, is] = [before, after].map((each) => (Object.hasOwn(each.properties, key) ? each.properties[key]! : null));
    return sameValue(was, is) ? [] : [[key, is] as const];
  });
  if (set.length === 0 && properties.length === 0) return undefined;
  return {
    ...(set.length > 0 && { set: Object.fromEntries(set) as Partial<Omit<T, "id" | "properties">> }),
    ...(properties.length > 0 && { properties: Object.fromEntries(properties) as PropertyPatch }),
  };
}

/** How many containers each node is inside, each worked out once, climbing in a loop as models can be very deep. */
function depthsIn(graph: Graph): (id: string) => number {
  const known = new Map<string, number>();
  return (start) => {
    const below: string[] = [];
    let id: string | null = start;
    while (id !== null && !known.has(id)) {
      below.push(id);
      id = graph.nodes.get(id)!.parentId;
    }
    let depth = id === null ? -1 : known.get(id)!;
    for (const each of below.reverse()) known.set(each, ++depth);
    return known.get(start)!;
  };
}

/** The fewest operations that make `after` of `before`. */
export function diffGraphs(before: Graph, after: Graph): Operation[] {
  const operations: Operation[] = [];
  const model = MODEL_FIELDS.filter((field) => before[field] !== after[field]);
  if (model.length > 0) {
    operations.push({ op: "updateModel", set: Object.fromEntries(model.map((field) => [field, after[field]])) });
  }

  const added: GraphNode[] = [];
  const updated: (Operation & { op: "updateNode" })[] = [];
  for (const node of after.nodes.values()) {
    const was = before.nodes.get(node.id);
    const changes = was && changesTo(was, node);
    if (!was) added.push(node);
    else if (changes) updated.push({ op: "updateNode", id: node.id, ...changes });
  }
  // Outermost first: whatever contains a node's new place is then already where it ends up, so no step makes a loop.
  const depth = depthsIn(after);
  added.sort((a, b) => depth(a.id) - depth(b.id));
  updated.sort((a, b) => depth(a.id) - depth(b.id));
  for (const node of added) operations.push({ op: "addNode", node });
  operations.push(...updated);

  // A node that is not in `after` goes, and takes what is still inside it and connected to it.
  const goes = (id: string) => before.nodes.has(id) && !after.nodes.has(id);
  for (const edge of before.edges.values()) {
    if (after.edges.has(edge.id) || goes(edge.sourceId) || goes(edge.targetId)) continue;
    operations.push({ op: "removeEdge", id: edge.id });
  }
  for (const edge of after.edges.values()) {
    const was = before.edges.get(edge.id);
    const changes = was && changesTo(was, edge);
    if (!was) operations.push({ op: "addEdge", edge });
    else if (changes) operations.push({ op: "updateEdge", id: edge.id, ...changes });
  }
  // Last, when all that stays has been moved out of them.
  for (const node of before.nodes.values()) {
    if (goes(node.id) && (node.parentId === null || !goes(node.parentId))) {
      operations.push({ op: "removeNode", id: node.id });
    }
  }
  return operations;
}
