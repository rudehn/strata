import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { randomUUID } from "node:crypto";
import { edge, node } from "@strata/core/testFixtures";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { Migrator } from "kysely/migration";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import pg from "pg";
import { ModelStore } from "../store/modelStore.ts";
import { request } from "../store/testStore.ts";
import { lockWaits, openWriter } from "../testServers.ts";
import { connect } from "./connect.ts";
import { migrate } from "./migrate.ts";
import * as initial from "./migrations/001_initial.ts";
import type { Database } from "./schema.ts";

let container: StartedPostgreSqlContainer;
let db: Kysely<Database>;
let warn: MockInstance;
let log: MockInstance;
// Longer than a busy machine can make a wait that is meant to end, so that no test turns on the server's 3 seconds.
const PATIENTLY = "60s";

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:16.15-alpine").start();
  db = connect(container.getConnectionUri(), 0);
}, 180_000);

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  return () => vi.restoreAllMocks();
});

afterAll(async () => {
  await db?.destroy();
  await container?.stop();
});

/** What the server before this one did at its start, which is all it asks of the database. */
const previousMigrator = () =>
  new Migrator({ db, provider: { getMigrations: () => Promise.resolve({ "001_initial": initial }) } });

const rows = async () => {
  const { rows } = await sql`
    select (select json_agg(n order by id) from nodes n) as nodes, (select json_agg(e order by id) from edges e) as edges
  `.execute(db);
  return rows;
};

const statistics = async () => {
  const { rows } = await sql<{ tablename: string }>`
    select tablename from pg_stats where attname = 'model_id' and tablename in ('nodes', 'edges')
  `.execute(db);
  return rows;
};

const columns = async () => {
  const { rows } = await sql<{ column_name: string }>`
    select column_name from information_schema.columns
    where table_name = 'edges' and column_name in ('color', 'pattern') order by column_name
  `.execute(db);
  return rows.map((row) => row.column_name);
};

/** Puts the table back to how the server before this one left it. */
const dropColumns = () => sql`alter table edges drop column if exists color, drop column if exists pattern`.execute(db);

/** The rows as they read once the columns are there, with every connection automatic. */
const automatic = (before: unknown[]) =>
  (before as { nodes: object[]; edges: object[] }[]).map(({ nodes, edges }) => ({
    nodes,
    edges: edges.map((each) => ({ ...each, color: null, pattern: null })),
  }));

const dumpDatabase = () =>
  container.exec([
    "pg_dump",
    `--username=${container.getUsername()}`,
    "--format=custom",
    "--file=/tmp/strata.dump",
    container.getDatabase(),
  ]);

const lockedByDump = async () => {
  const { rows } = await sql<{ name: string }>`
    select c.relname as name from pg_locks l
    join pg_stat_activity a on a.pid = l.pid join pg_class c on c.oid = l.relation
    where a.application_name = 'pg_dump' and l.granted
  `.execute(db);
  return rows.map((row) => row.name);
};

it("upgrades a database with data in it, which the server before still starts on", async () => {
  await previousMigrator().migrateToLatest();
  const model = "00000000-0000-4000-8000-000000000001";
  await sql`insert into models (id, name, description) values (${model}, 'Shop', '')`.execute(db);
  await sql`
    insert into nodes select ${model}, gen_random_uuid(), null, '', '', '', '{}', 0, 0, 1, 1 from generate_series(1, 100)
  `.execute(db);
  await sql`insert into edges select model_id, gen_random_uuid(), id, id, '', '', '{}' from nodes`.execute(db);
  await sql`analyze`.execute(db);
  expect(await statistics()).toHaveLength(2);
  const before = await rows();

  await migrate(db);
  await sql`analyze`.execute(db);

  expect(await statistics()).toEqual([]);
  expect(await columns()).toEqual(["color", "pattern"]);
  expect(await rows()).toEqual(automatic(before));
  expect((await previousMigrator().migrateToLatest()).error).toBeUndefined();
});

/** Puts the tables back to gathering statistics of the model, so that a start has the step to do again. */
async function undoStep(): Promise<void> {
  for (const table of ["nodes", "edges"]) {
    await sql`alter table ${sql.table(table)} alter column model_id set statistics -1`.execute(db);
  }
}

const stepDone = async () => {
  const { rows } = await sql<{ targets: number[] }>`
    select array_agg(attstattarget::int) as targets from pg_attribute
    where attrelid in ('nodes'::regclass, 'edges'::regclass) and attname = 'model_id'
  `.execute(db);
  return rows[0]?.targets.every((target) => target === 0);
};

it("lets two servers add the columns at once", async () => {
  await dropColumns();
  const writer = await openWriter(container.getConnectionUri());

  const starts = Promise.all([migrate(db, PATIENTLY), migrate(db, PATIENTLY)]);
  await lockWaits(db, 2);
  await writer.finish();
  await starts;

  expect(await columns()).toEqual(["color", "pattern"]);
});

it("waits for a running backup to add the columns, says so, and both succeed", async () => {
  await dropColumns();
  // Holds the dump half way: it locks the tables one by one, and comes to this one after the edges.
  const holder = new pg.Client({ connectionString: container.getConnectionUri() });
  await holder.connect();
  await holder.query("begin");
  await holder.query("lock table changes in access exclusive mode");
  const dump = dumpDatabase();
  await vi.waitUntil(async () => (await lockedByDump()).includes("edges"), { timeout: 20_000 });

  const starting = migrate(db, PATIENTLY);
  await lockWaits(db, 2);
  expect(log.mock.calls.join()).toMatch(/color and pattern.*waits.*backup/s);
  await holder.query("commit");
  await holder.end();
  await starting;

  expect(await dump).toMatchObject({ exitCode: 0 });
  expect(await columns()).toEqual(["color", "pattern"]);
});

it("takes no lock and says nothing once the columns are there", async () => {
  await migrate(db);
  log.mockClear();
  const writer = await openWriter(container.getConnectionUri());

  await migrate(db);

  expect(log).not.toHaveBeenCalled();
  await writer.finish();
});

it("lets two servers starting at once both finish behind a writer", async () => {
  await undoStep();
  const writer = await openWriter(container.getConnectionUri());

  const starts = Promise.all([migrate(db, PATIENTLY), migrate(db, PATIENTLY)]);
  await lockWaits(db, 2);
  await writer.finish();
  await starts;

  expect(await stepDone()).toBe(true);
  expect(warn).not.toHaveBeenCalled();
});

it("takes no lock once the step is done", async () => {
  await migrate(db);
  const writer = await openWriter(container.getConnectionUri());

  await migrate(db);

  expect(warn).not.toHaveBeenCalled();
  await writer.finish();
});

it("skips the step while a writer goes on too long, says so, and does it at the next start", async () => {
  await undoStep();
  const writer = await openWriter(container.getConnectionUri());

  await migrate(db);

  expect(await stepDone()).toBe(false);
  expect(warn.mock.calls.join()).toMatch(/skipped.*lock timeout.*within a day.*restart the server/s);
  await writer.finish();
  await migrate(db);
  expect(await stepDone()).toBe(true);
});

// A dump locks the tables one by one and reads about their indexes afterwards, which the step gives new ids.
it("leaves the step for later while a backup runs, and the backup succeeds", async () => {
  await undoStep();
  const writer = await openWriter(container.getConnectionUri());
  const starting = migrate(db, PATIENTLY);
  await lockWaits(db, 1);
  const dump = dumpDatabase();
  await lockWaits(db, 2);

  await writer.finish();
  await starting;

  expect(await dump).toMatchObject({ exitCode: 0 });
  expect(await stepDone()).toBe(false);
  expect(warn.mock.calls.join()).toMatch(/skipped.*backup.*within a day/s);
  await migrate(db);
  expect(await stepDone()).toBe(true);
});

it("says what to do when the server does not own the tables, without saying where the database is", async () => {
  await undoStep();
  await sql`create role guest login password 'guest'`.execute(db);
  await sql`grant all on all tables in schema public to guest`.execute(db);
  const url = new URL(container.getConnectionUri());
  url.username = "guest";
  url.password = "guest";
  const guest = connect(url.href, 0);

  await migrate(guest);
  await guest.destroy();

  const said = warn.mock.calls.join();
  expect(said).toMatch(/skipped.*must be owner.*owner of the tables/s);
  for (const detail of [url.hostname, url.port, "guest"]) expect(said).not.toContain(detail);
  expect(await stepDone()).toBe(false);
});

it("fails no edit made while it starts", async () => {
  const store = new ModelStore(db);
  const model = (await store.create({ name: "Busy", description: "" })).id;
  let writing = true;
  let edits = 0;
  // Each edit touches nodes and edges, in the order the store writes them.
  const write = async () => {
    while (writing) {
      const [one, two, link] = [randomUUID(), randomUUID(), randomUUID()];
      const added = await store.change(
        model,
        request(
          [
            { op: "addNode", node: { ...node(1), id: one } },
            { op: "addNode", node: { ...node(1), id: two } },
            { op: "addEdge", edge: { ...edge(1, 1, 1), id: link, sourceId: one, targetId: two } },
          ],
          { batchId: randomUUID() },
        ),
      );
      const removed = await store.change(model, request([{ op: "removeNode", id: one }], { batchId: randomUUID() }));
      expect([added.status, removed.status]).toEqual(["applied", "applied"]);
      edits += 2;
    }
  };
  const writers = Promise.all([write(), write(), write()]);

  // A start that fails or an edit that fails rejects here.
  const starts = async () => {
    for (let start = 0; start < 10; start++) {
      await undoStep();
      const before = edits;
      await vi.waitUntil(() => edits > before, { timeout: 20_000 });
      await migrate(db, PATIENTLY);
      expect(await stepDone()).toBe(true);
    }
    writing = false;
  };

  await Promise.all([starts(), writers]);
  expect(warn).not.toHaveBeenCalled();
}, 60_000);
