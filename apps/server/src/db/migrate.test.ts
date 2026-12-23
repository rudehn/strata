import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { Migrator } from "kysely/migration";
import { afterAll, beforeAll, expect, it } from "vitest";
import { connect } from "./connect.ts";
import { migrate } from "./migrate.ts";
import * as initial from "./migrations/001_initial.ts";
import type { Database } from "./schema.ts";

let container: StartedPostgreSqlContainer;
let db: Kysely<Database>;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:16.15-alpine").start();
  db = connect(container.getConnectionUri(), 0);
}, 180_000);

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

  // Twice at once, as two servers starting together would, and once more, as the next start does.
  await Promise.all([migrate(db), migrate(db)]);
  await migrate(db);
  await sql`analyze`.execute(db);

  expect(await statistics()).toEqual([]);
  expect(await rows()).toEqual(before);
  expect((await previousMigrator().migrateToLatest()).error).toBeUndefined();
});
