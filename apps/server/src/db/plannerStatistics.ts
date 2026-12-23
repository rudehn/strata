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

// Well inside the time the container's health check gives a start.
const WAIT_FOR_LOCKS = "3s";
const NOT_OWNER = "42501";

/**
 * Stops the database gathering statistics about which model a row is in. Safe to run again, and at once. A server
 * without this is only slower at large deletions, so where it cannot be done it says so and leaves it to the next start.
 */
export async function forgetModelStatistics(db: Kysely<Database>): Promise<void> {
  try {
    await db.transaction().execute(async (trx) => {
      const { rows } = await sql`
        select 1 from pg_attribute
        where attrelid in ('nodes'::regclass, 'edges'::regclass) and attname = 'model_id'
          and attstattarget is distinct from 0
      `.execute(trx);
      // The tables are locked against everything while they are altered, so only when there is something to do.
      if (rows.length === 0) return;
      await sql`set local lock_timeout = ${sql.lit(WAIT_FOR_LOCKS)}`.execute(trx);
      // Every edit locks its model before anything else, so holding this first cannot deadlock with one. The
      // server that was here before may still be writing.
      await sql`lock table models in access exclusive mode`.execute(trx);
      for (const statement of statements) await statement.execute(trx);
    });
  } catch (error) {
    // Only what the database itself says: other errors can name its address.
    const reason = error instanceof pg.DatabaseError ? error.message : "the database did not answer";
    const remedy =
      error instanceof pg.DatabaseError && error.code === NOT_OWNER
        ? "Make the user in DATABASE_URL the owner of the tables, then restart the server."
        : "It is tried again at the next start, so restart the server once the database is quiet.";
    console.warn(
      `A step that keeps large deletions fast was skipped: ${reason}. Until it is done they can take minutes. ${remedy}`,
    );
  }
}
