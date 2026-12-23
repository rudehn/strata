import { sql } from "kysely";
import type { Kysely } from "kysely";
import pg from "pg";
import type { Database } from "./schema.ts";

// The database checks each deleted node for rows that refer to it, by model and node. Statistics of the model column
// name the models there were when they were last gathered, so a newer one looks empty. Reading the whole model through
// the primary key then seems as cheap as looking the node up, and deleting a large node takes minutes. Without them,
// every model looks like a small share of the table, and the index that leads with the node is always the cheaper.
//
// Not a migration, which the server before this one would refuse to start on, so that a failed deploy could not be
// rolled back. It changes nothing that server reads.
const statements = [
  // Changing the type to what it already is drops the statistics there are, which nothing else does short of editing
  // the system catalog. No row or index is rewritten.
  sql`alter table nodes alter column model_id type uuid`,
  sql`alter table edges alter column model_id type uuid`,
  sql`alter table nodes alter column model_id set statistics 0`,
  sql`alter table edges alter column model_id set statistics 0`,
];

/** How long the step waits for a lock: well inside the time the container's health check gives a start. */
export const WAIT_FOR_LOCKS = "3s";
const NOT_OWNER = "42501";

// pg_dump locks the tables one by one, and asks about their indexes only then. The step gives the indexes new ids, so
// a dump that has connected but not finished asking can fail with "cache lookup failed for index". Looked for once
// the edits are held off, when a dump that has begun is connected; one that connects in the last few milliseconds
// before the commit can still fail.
const backupRuns = async (db: Kysely<Database>): Promise<boolean> => {
  const { rows } = await sql`
    select 1 from pg_stat_activity where datname = current_database() and application_name = 'pg_dump'
  `.execute(db);
  return rows.length > 0;
};

const skipped = (reason: string, remedy: string) =>
  console.warn(
    `A step that keeps large deletions fast was skipped: ${reason}. Until it is done they can take minutes. ${remedy}`,
  );

const TRIED_AGAIN =
  "It is tried again within a day. If this keeps appearing, restart the server while no backup or large edit runs.";

/**
 * Stops the database gathering statistics about which model a row is in. Safe to run again, and at once. A server
 * without this is only slower at large deletions, so where it cannot be done it says so and leaves it for later.
 */
export async function forgetModelStatistics(db: Kysely<Database>, waitForLocks = WAIT_FOR_LOCKS): Promise<void> {
  try {
    await db.transaction().execute(async (trx) => {
      const { rows } = await sql`
        select 1 from pg_attribute
        where attrelid in ('nodes'::regclass, 'edges'::regclass) and attname = 'model_id'
          and attstattarget is distinct from 0
      `.execute(trx);
      // The tables are locked against everything while they are altered, so only when there is something to do.
      if (rows.length === 0) return;
      await sql`set local lock_timeout = ${sql.lit(waitForLocks)}`.execute(trx);
      // Every edit locks its model before anything else, so holding this first cannot deadlock with one. The
      // server that was here before may still be writing.
      await sql`lock table models in access exclusive mode`.execute(trx);
      if (await backupRuns(trx)) return skipped("a backup (pg_dump) is running", TRIED_AGAIN);
      for (const statement of statements) await statement.execute(trx);
    });
  } catch (error) {
    // Only what the database itself says: other errors can name its address.
    const reason = error instanceof pg.DatabaseError ? error.message : "the database did not answer";
    const remedy =
      error instanceof pg.DatabaseError && error.code === NOT_OWNER
        ? "Make the user in DATABASE_URL the owner of the tables, then restart the server."
        : TRIED_AGAIN;
    skipped(reason, remedy);
  }
}
