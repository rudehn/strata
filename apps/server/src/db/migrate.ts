import type { Kysely } from "kysely";
import { Migrator } from "kysely/migration";
import { addColumns } from "./addedColumns.ts";
import * as initial from "./migrations/001_initial.ts";
import { forgetModelStatistics } from "./plannerStatistics.ts";
import type { Database } from "./schema.ts";

/**
 * Brings the database up to date. Safe to run again, and from two processes at once.
 *
 * @param waitForLocks How long to wait for tables in use, where that is not needed to start.
 */
export async function migrate(db: Kysely<Database>, waitForLocks?: string): Promise<void> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve({ "001_initial": initial }) },
  });
  const { error } = await migrator.migrateToLatest();
  if (error !== undefined) throw new Error("The database could not be brought up to date.", { cause: error });
  await addColumns(db);
  await forgetModelStatistics(db, waitForLocks);
}
