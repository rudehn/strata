// In a file of its own: it switches autovacuum off and fills the statistics, which no other test should inherit.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import { edge, node } from "@strata/core/testFixtures";
import { sql } from "kysely";
import { expect, it } from "vitest";
import { connect } from "../db/connect.ts";
import { ModelStore } from "./modelStore.ts";
import { request, useStore } from "./testStore.ts";

const test = useStore();
const { create, change } = test;

/**
 * A container with nodes in it, each with two connections. The ids are random, as the app's are: ids in order would
 * make the planner think better of the right index than it does in use.
 */
function contents(nodes: number): { holder: string; operations: Operation[] } {
  const [holder, ...ids] = Array.from({ length: nodes + 1 }, () => randomUUID()) as [string, ...string[]];
  const inside = ids.map((inner) => ({ ...node(1, { parentId: holder }), id: inner }));
  const edges = Array.from({ length: nodes * 2 }, (_, n) => ({
    ...edge(1, 1, 1),
    id: randomUUID(),
    sourceId: ids[n % nodes] as string,
    targetId: ids[(n * 7 + 3) % nodes] as string,
  }));
  return {
    holder,
    operations: [
      { op: "addNode", node: { ...node(1), id: holder } },
      ...inside.map((added): Operation => ({ op: "addNode", node: added })),
      ...edges.map((added): Operation => ({ op: "addEdge", edge: added })),
    ],
  };
}

/** Far over the 20,000 or so that the deletion reads, and far under the million that reading the model per row takes. */
const ROWS = 1500;
const MOST_READ = 50 * ROWS;

async function entriesRead(): Promise<{ total: number; deleted: number }> {
  const { rows } = await sql<{ total: number; deleted: number }>`
    select
      (select sum(idx_tup_read)::int from pg_stat_user_indexes where relname in ('nodes', 'edges'))
        + (select sum(seq_tup_read)::int from pg_stat_user_tables where relname in ('nodes', 'edges')) as total,
      (select sum(n_tup_del)::int from pg_stat_user_tables where relname in ('nodes', 'edges')) as deleted
  `.execute(test.db);
  return rows[0] as { total: number; deleted: number };
}

// Deleting a large node once took minutes. The database checks each deleted row for rows that refer to it, and when
// its statistics did not know the model, it took that model for an empty one and read all of it for every check.
it("reads little more than it deletes, in a model the statistics have never seen", async () => {
  for (const table of ["nodes", "edges"]) {
    await sql`alter table ${sql.table(table)} set (autovacuum_enabled = false)`.execute(test.db);
  }
  for (let other = 0; other < 5; other++) await change(await create("Other"), contents(400).operations);
  await sql`analyze`.execute(test.db);
  const model = await create();
  const { holder, operations } = contents(500);
  await change(model, operations);

  // Counted on a connection of its own, which hands over its counts when it closes.
  const writer = connect(test.url);
  const before = await entriesRead();
  await new ModelStore(writer).change(model, request([{ op: "removeNode", id: holder }], { batchId: randomUUID() }));
  await writer.destroy();

  await expect.poll(async () => (await entriesRead()).deleted - before.deleted, { timeout: 60_000 }).toBe(ROWS + 1);
  expect((await entriesRead()).total - before.total).toBeLessThan(MOST_READ);
}, 120_000);

// A connection keeps the plan it made for a whole large deletion. Made while the edges were next to none, it searches
// them row by row, and would still do so for the next large deletion, after they have grown.
it("does not reuse the plan of one large deletion for the next", async () => {
  // One connection, as one of the pool's is used again and again.
  const writer = connect(test.url);
  const store = new ModelStore(writer);
  const remove = async (holder: string, model: string) =>
    store.change(model, request([{ op: "removeNode", id: holder }], { batchId: randomUUID() }));

  const small = await create();
  const { holder: first, operations } = contents(1000);
  await change(small, operations.filter(({ op }) => op === "addNode").concat(operations.slice(-2)));
  await sql`vacuum analyze nodes`.execute(test.db);
  await sql`vacuum analyze edges`.execute(test.db);
  const before = await entriesRead();
  await remove(first, small);

  // Another model stays in the table, to be read by any check that searches it row by row.
  await change(await create(), contents(1000).operations);
  const model = await create();
  const grown = contents(1000);
  await change(model, grown.operations);
  await remove(grown.holder, model);
  await writer.destroy();

  await expect.poll(async () => (await entriesRead()).deleted - before.deleted, { timeout: 60_000 }).toBe(1003 + 3001);
  expect((await entriesRead()).total - before.total).toBeLessThan(50 * 3001);
}, 120_000);

// Last, because the counts of its deletions reach the statistics whenever its connections next hand them over.
it("plans once for a large deletion, and for the tables as they are every time otherwise", async () => {
  // Says at each commit of a deletion how its checks were planned.
  await sql`create table planned (mode text)`.execute(test.db);
  await sql`
    create function note_plan_mode() returns trigger language plpgsql as
    $$ begin insert into planned values (current_setting('plan_cache_mode')); return null; end $$
  `.execute(test.db);
  await sql`
    create constraint trigger note_plan_mode after delete on nodes deferrable initially deferred
    for each row execute function note_plan_mode()
  `.execute(test.db);
  const modeOfDeleting = async (nodes: number) => {
    await sql`truncate planned`.execute(test.db);
    const model = await create();
    const { holder, operations } = contents(nodes - 1);
    await change(model, operations);
    await change(model, [{ op: "removeNode", id: holder }]);
    const { rows } = await sql<{ mode: string }>`select distinct mode from planned`.execute(test.db);
    return rows.map(({ mode }) => mode);
  };

  expect(await modeOfDeleting(999)).toEqual(["force_custom_plan"]);
  expect(await modeOfDeleting(1000)).toEqual(["force_generic_plan"]);
  // The connection is left as it was.
  expect(await modeOfDeleting(999)).toEqual(["force_custom_plan"]);
  await sql`drop trigger note_plan_mode on nodes`.execute(test.db);
});
