import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import type { Database } from "./schema.ts";

export function connect(connectionString: string): Kysely<Database> {
  // Postgres otherwise keeps the plan it first made for each foreign key check, often when the tables were nearly
  // empty, and then searches them row by row for every row of a large batch.
  const pool = new pg.Pool({ connectionString, options: "-c plan_cache_mode=force_custom_plan" });
  // A dropped connection raises an "error" event, which ends the process if nothing listens for it.
  // The pool reports the drop of an idle connection, and replaces it.
  pool.on("error", (error) => console.error("A database connection dropped:", error.message));
  // The pool stops listening while a connection is in use. Whoever is using it learns of the drop from the
  // failed query, so there is nothing more to do here.
  pool.on("connect", (client) => client.on("error", () => {}));
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
