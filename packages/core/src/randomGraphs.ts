// Random graphs and batches for the property tests.
import * as fc from "fast-check";
import { applied, edge, id, node } from "./testFixtures.ts";
import { applyBatch, emptyGraph } from "./index.ts";
import type { EdgeColor, EdgePattern, Graph, GraphEdge, GraphNode, Operation, PropertyValue } from "./index.ts";

// The pools are small so that a batch often meets the same thing again, including adding and removing it.
const NODE_IDS = [1, 2, 3, 4, 5, 6, 7, 8];
const EDGE_IDS = [11, 12, 13, 14, 15, 16, 17, 18];

const values: (PropertyValue | null)[] = [
  null,
  { kind: "text", value: "a" },
  { kind: "text", value: "1" },
  { kind: "number", value: 1 },
  { kind: "boolean", value: false },
];

/** A wish for an operation, which becomes a real one against whatever the graph holds by then. */
const wish = fc.record({
  op: fc.constantFrom<Operation["op"]>(
    // Repeated entries are more likely, which keeps the graphs full and deep.
    ...(["addNode", "addNode", "addNode", "addEdge", "addEdge", "addEdge"] as const),
    ...(["updateNode", "updateNode", "updateEdge", "updateEdge"] as const),
    ...(["removeNode", "removeEdge", "updateModel"] as const),
  ),
  first: fc.nat(),
  second: fc.nat(),
  third: fc.nat(),
  word: fc.constantFrom("", "a", "b"),
  key: fc.constantFrom("p", "q", "toString"),
  value: fc.constantFrom(...values),
});

type Wish = typeof wish extends fc.Arbitrary<infer T> ? T : never;

// A value for each field that can be set by itself. The types make sure that a new field gets one.
const nodeValues = ({ word, third }: Wish) =>
  ({
    type: word,
    name: word,
    description: word,
    x: third % 3,
    y: third % 2 ? null : 1,
    width: 100 + (third % 3),
    height: 100 + (third % 2),
  }) satisfies Record<Exclude<keyof GraphNode, "id" | "parentId" | "properties">, unknown>;
// Few, so that a batch often sets what is already there, and back again.
const COLORS: (EdgeColor | null)[] = [null, "teal", "red"];
const PATTERNS: (EdgePattern | null)[] = [null, "solid", "dotted"];
const edgeValues = ({ word, second, third }: Wish) =>
  ({
    type: word,
    name: word,
    color: COLORS[(second + third) % COLORS.length]!,
    pattern: PATTERNS[third % PATTERNS.length]!,
  }) satisfies Record<
    Exclude<keyof GraphEdge, "id" | "sourceId" | "targetId" | "properties">,
    unknown
  >;

/** A change to one of the fields, whichever the number picks. */
const oneField = (values: Record<string, unknown>, n: number) =>
  Object.fromEntries([Object.entries(values)[n % Object.keys(values).length]!]);

const pick = <T>(items: T[], n: number): T | undefined => items[n % Math.max(items.length, 1)];

function toOperation(graph: Graph, wished: Wish): Operation | null {
  const { op, first, second, third, word, key, value } = wished;
  const nodes = [...graph.nodes.keys()];
  const edges = [...graph.edges.keys()];
  const parentId = pick([null, ...nodes], second) ?? null;
  const properties = value ? { [key]: value } : {};
  switch (op) {
    case "updateModel":
      return { op, set: first % 2 ? { name: word || "Shop" } : { description: word } };
    case "addNode": {
      const free = pick(
        NODE_IDS.filter((n) => !graph.nodes.has(id(n))),
        first,
      );
      return free === undefined ? null : { op, node: node(free, { parentId, name: word, properties }) };
    }
    case "updateNode": {
      const target = pick(nodes, first);
      const sets = [
        { parentId },
        oneField(nodeValues(wished), second),
        { y: null, type: word },
        { parentId, x: third % 2, y: 0 },
      ];
      const set = sets[third % sets.length];
      return target === undefined ? null : { op, id: target, ...(set && { set }), properties: { [key]: value } };
    }
    case "removeNode": {
      const target = pick(nodes, first);
      return target === undefined ? null : { op, id: target };
    }
    case "addEdge": {
      const free = pick(
        EDGE_IDS.filter((n) => !graph.edges.has(id(n))),
        first,
      );
      const source = pick(nodes, second);
      const target = pick(nodes, third);
      if (free === undefined || source === undefined || target === undefined) return null;
      return { op, edge: { ...edge(free, 1, 1, { ...edgeValues(wished), properties }), sourceId: source, targetId: target } };
    }
    case "updateEdge": {
      const target = pick(edges, first);
      const end = pick(nodes, second);
      if (target === undefined || end === undefined) return null;
      const set = [{ sourceId: end }, { targetId: end }, oneField(edgeValues(wished), first)][third % 3];
      return { op, id: target, ...(set && { set }), properties: { [key]: value } };
    }
    case "removeEdge": {
      const target = pick(edges, first);
      return target === undefined ? null : { op, id: target };
    }
  }
}

/** Turns wishes into a batch that applies, leaving out those that cannot be granted. */
export function batch(start: Graph, wishes: Wish[]) {
  let graph = start;
  const operations: Operation[] = [];
  for (const wished of wishes) {
    const operation = toOperation(graph, wished);
    const result = operation && applyBatch(graph, [operation]);
    if (operation && result?.ok) {
      graph = result.graph;
      operations.push(operation);
    }
  }
  return { ...applied(start, operations), operations };
}

export const graphs = fc
  .array(wish, { minLength: 10, maxLength: 60, size: "max" })
  .map((wishes) => batch(emptyGraph("Shop"), wishes).graph);
export const changes = fc.array(wish, { minLength: 1, maxLength: 20, size: "max" });
