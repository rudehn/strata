import { batchSchema, planReversal } from "@strata/core";
import type { Effect, Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { sql } from "kysely";
import { expect, it } from "vitest";
import { useStore } from "./testStore.ts";

// In a file of its own, with its own database, so that a slow run holds up no other test.
const test = useStore();
const { create, change, graphOf, history } = test;

it("adds, removes and brings back a model at the target size", async () => {
  const model = await create();
  const nodes = 10_000;
  const add: Operation[] = [
    // Most nodes are inside one of the first hundred.
    ...Array.from({ length: nodes }, (_, n) => addNode(n + 1, n < 100 ? {} : { parentId: id((n % 100) + 1) })),
    ...Array.from({ length: 20_000 }, (_, n) =>
      addEdge(100_000 + n, (n % nodes) + 1, ((n * 7 + 3) % nodes) + 1),
    ),
  ];
  // Contents first, since removing a container takes them with it.
  const remove: Operation[] = Array.from({ length: nodes }, (_, n) => ({ op: "removeNode", id: id(nodes - n) }));

  // The worst case for the database: its statistics still describe tables that hold next to nothing.
  await change(await create("Small"), [addNode(1), addNode(2), addEdge(3, 1, 2)]);
  await sql`analyze`.execute(test.db);

  expect(await change(model, batchSchema.parse(add))).toMatchObject({ status: "applied", revision: 1 });
  const full = await graphOf(model);
  expect([full.nodes.size, full.edges.size]).toEqual([nodes, 20_000]);

  expect(await change(model, batchSchema.parse(remove))).toMatchObject({ status: "applied", revision: 2 });
  const empty = await graphOf(model);
  expect([empty.nodes.size, empty.edges.size]).toEqual([0, 0]);

  const effects = (await history(model))[1]?.effects as Effect[];
  const undo = planReversal(empty, effects);
  expect(undo.conflicts).toEqual([]);
  expect(await change(model, batchSchema.parse(undo.operations))).toMatchObject({ status: "applied", revision: 3 });
  expect(await graphOf(model)).toEqual(full);
  // The statistics above are the ones that once made saving take over a minute. There is no time limit, because this
  // proves that the model survives, not how fast: a clock would also run on while a laptop sleeps. What keeps saving
  // fast is pinned in modelStore.test.ts, by the plan cache mode and the column order of the indexes, and in
  // modelStore.plans.test.ts, by how little a deletion reads.
}, 0);
