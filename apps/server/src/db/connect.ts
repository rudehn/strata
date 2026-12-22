import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import type { Database } from "./schema.ts";

export function connect(connectionString: string): Kysely<Database> {
  // Postgres otherwise keeps the plan it first made for each foreign key check, often when the tables were nearly
  // empty, and then searches them row by row for every row of a large batch.
  const pool = new pg.Pool({ connectionString, options: "-c plan_cache_mode=force_custom_plan" });
  // The pool replaces an idle connection that drops; without a listener the drop would end the process.
  pool.on("error", (error) => console.error("A database connection dropped:", error.message));
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
