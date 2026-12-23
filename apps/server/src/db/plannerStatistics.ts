import { sql } from "kysely";
import type { Kysely } from "kysely";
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

/** Stops the database gathering statistics about which model a row is in. Safe to run again, and at once. */
export async function forgetModelStatistics(db: Kysely<Database>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    // Held until the commit, so that of two servers starting together only one alters the tables.
    await sql`select pg_advisory_xact_lock(hashtext('strata model statistics'))`.execute(trx);
    const { rows } = await sql`
      select 1 from pg_attribute
      where attrelid in ('nodes'::regclass, 'edges'::regclass) and attname = 'model_id' and attstattarget <> 0
    `.execute(trx);
    // The tables are locked against everything while they are altered, so only when there is something to do.
    if (rows.length === 0) return;
    for (const statement of statements) await statement.execute(trx);
  });
}
