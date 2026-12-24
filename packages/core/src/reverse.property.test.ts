import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applied, edge, id, node } from "./testFixtures.ts";
import { applyBatch, batchSchema, emptyGraph, planReversal } from "./index.ts";
import type { EdgeColor, EdgePattern, Graph, Operation, PropertyValue } from "./index.ts";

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

// Few, so that a batch often sets what is already there, and back again.
const COLORS: (EdgeColor | null)[] = [null, "teal", "red"];
const PATTERNS: (EdgePattern | null)[] = [null, "solid", "dotted"];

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

const pick = <T>(items: T[], n: number): T | undefined => items[n % Math.max(items.length, 1)];

function toOperation(graph: Graph, { op, first, second, third, word, key, value }: Wish): Operation | null {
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
      const sets = [{ parentId }, { name: word }, { x: third % 3 }, { y: null, type: word }, { parentId, x: third % 2, y: 0 }];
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
      const look = { color: pick(COLORS, first + third) ?? null, pattern: pick(PATTERNS, second + third) ?? null };
      return { op, edge: { ...edge(free, 1, 1, { name: word, ...look, properties }), sourceId: source, targetId: target } };
    }
    case "updateEdge": {
      const target = pick(edges, first);
      const end = pick(nodes, second);
      if (target === undefined || end === undefined) return null;
      const color = pick(COLORS, first + third) ?? null;
      const pattern = pick(PATTERNS, second + third) ?? null;
      const sets = [{ sourceId: end }, { targetId: end }, { name: word }, { type: word }, { color }, { pattern }];
      const set = [...sets, { color, pattern }][third % 7];
      return { op, id: target, ...(set && { set }), properties: { [key]: value } };
    }
    case "removeEdge": {
      const target = pick(edges, first);
      return target === undefined ? null : { op, id: target };
    }
  }
}

/** Turns wishes into a batch that applies, leaving out those that cannot be granted. */
function batch(start: Graph, wishes: Wish[]) {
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
  return applied(start, operations);
}

// Every field by its path, such as `node:<id>:properties.p`. A field that is absent has no entry.
function fieldsOf({ name, description, nodes, edges }: Graph): Map<string, unknown> {
  const fields = new Map<string, unknown>([
    ["model:name", name],
    ["model:description", description],
  ]);
  for (const [entity, records] of [["node", nodes], ["edge", edges]] as const) {
    for (const record of records.values()) {
      const { properties, ...plain } = record;
      for (const [field, value] of Object.entries(plain)) fields.set(`${entity}:${record.id}:${field}`, value);
      for (const [key, value] of Object.entries(properties)) fields.set(`${entity}:${record.id}:properties.${key}`, value);
    }
  }
  return fields;
}

const differ = (a: Map<string, unknown>, b: Map<string, unknown>, path: string): boolean =>
  JSON.stringify(a.get(path)) !== JSON.stringify(b.get(path));

/** What the reversal lost of the edits that followed the change: nothing, if it is safe. */
function overwritten(changed: Graph, current: Graph, undone: Graph): string[] {
  const [left, edited, after] = [changed, current, undone].map(fieldsOf) as [
    Map<string, unknown>,
    Map<string, unknown>,
    Map<string, unknown>,
  ];
  return [...new Set([...left.keys(), ...edited.keys()])].filter(
    (path) => differ(left, edited, path) && differ(after, edited, path),
  );
}

const graphs = fc.array(wish, { minLength: 10, maxLength: 60, size: "max" }).map((wishes) => batch(emptyGraph("Shop"), wishes).graph);
const changes = fc.array(wish, { minLength: 1, maxLength: 20, size: "max" });

// Thousands of made-up cases, which a busy machine can take longer over than a test is given by default.
const SLOW = { timeout: 30_000 };

describe("planReversal, for any graph and any change", SLOW, () => {
  it("gives back the graph, and then gives back the change", async () => {
    await fc.assert(
      fc.property(graphs, changes, (graph, wishes) => {
        const change = batch(graph, wishes);

        const undo = planReversal(change.graph, change.effects);
        const undone = applied(change.graph, undo.operations);
        const redo = planReversal(undone.graph, undone.effects);

        expect(undo.conflicts).toEqual([]);
        expect(undone.graph).toEqual(graph);
        expect(redo.conflicts).toEqual([]);
        expect(applied(undone.graph, redo.operations).graph).toEqual(change.graph);
      }),
      { numRuns: 1000 },
    );
  });

  it("never puts a moved node back anywhere but where it was", async () => {
    await fc.assert(
      fc.property(graphs, changes, changes, (graph, wishes, others) => {
        const change = batch(graph, wishes);
        const current = batch(change.graph, others).graph;

        const undo = planReversal(current, change.effects);
        const undone = applied(current, undo.operations).graph;

        for (const [nodeId, was] of graph.nodes) {
          const [left, edited, after] = [change.graph, current, undone].map((each) => each.nodes.get(nodeId));
          // Only one that the reversal itself takes back to the container it was in.
          if (!left || !edited || !after || left.parentId === was.parentId) continue;
          if (edited.parentId !== left.parentId || after.parentId !== was.parentId) continue;
          expect({ x: after.x, y: after.y }).toEqual({ x: was.x, y: was.y });
        }
      }),
      { numRuns: 3000 },
    );
  });

  // Entries saved before a move recorded a position that it left as it was.
  it("still reverses a move recorded without the position it kept", async () => {
    await fc.assert(
      fc.property(graphs, changes, (graph, wishes) => {
        const change = batch(graph, wishes);
        const saved = change.effects.filter(
          (effect) => !("field" in effect && (effect.field === "x" || effect.field === "y") && effect.before === effect.after),
        );

        const undo = planReversal(change.graph, saved);
        const undone = applied(change.graph, undo.operations);
        const redo = planReversal(undone.graph, undone.effects);

        expect(undo.conflicts).toEqual([]);
        expect(undone.graph).toEqual(graph);
        expect(redo.conflicts).toEqual([]);
        expect(applied(undone.graph, redo.operations).graph).toEqual(change.graph);
      }),
      { numRuns: 1000 },
    );
  });

  it("plans only operations that apply, whatever has changed since", async () => {
    await fc.assert(
      fc.property(graphs, changes, changes, (graph, wishes, others) => {
        const change = batch(graph, wishes);
        const current = batch(change.graph, others).graph;

        const undo = planReversal(current, change.effects);
        const undone = applied(current, undo.operations);

        expect(overwritten(change.graph, current, undone.graph)).toEqual([]);
        if (undo.operations.length > 0) expect(batchSchema.safeParse(undo.operations).success).toBe(true);
        // What could be reversed is done, so asking again finds nothing more to do.
        if (undo.conflicts.length === 0) {
          expect(planReversal(undone.graph, change.effects).operations).toEqual([]);
        }
      }),
      { numRuns: 1000 },
    );
  });
});
