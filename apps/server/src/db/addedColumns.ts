import { sql } from "kysely";
import type { Kysely } from "kysely";
import type { Database } from "./schema.ts";

/**
 * Adds the columns that came after the initial migration, if they are missing. Safe to run again, and at once.
 *
 * Not a migration, which the server before this one would refuse to start on, so that a failed deploy could not be
 * rolled back. That server leaves columns it does not know as they are. Unlike the statistics step, this one is never
 * skipped, as the server needs the columns: it waits for whoever has the table.
 */
export async function addColumns(db: Kysely<Database>): Promise<void> {
  const { rows } = await sql`
    select 1 from pg_attribute
    where attrelid = 'edges'::regclass and attname in ('color', 'pattern') and not attisdropped
  `.execute(db);
  // Altering locks the table against everything, even where there is nothing to add.
  if (rows.length === 2) return;
  console.log(
    "Adding the color and pattern of connections to the database. This waits for whatever is using them, such as a backup.",
  );
  await sql`alter table edges add column if not exists color text, add column if not exists pattern text`.execute(db);
}
