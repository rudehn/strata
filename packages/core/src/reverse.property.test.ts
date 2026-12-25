import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { batch, changes, graphs } from "./randomGraphs.ts";
import { applied } from "./testFixtures.ts";
import { batchSchema, planReversal } from "./index.ts";
import type { Graph } from "./index.ts";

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
