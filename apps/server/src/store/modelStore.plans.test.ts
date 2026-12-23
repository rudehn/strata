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
      (select sum(idx_tup_read)::int from pg_stat_user_indexes where relname in ('nodes', 'edges')) as total,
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
