import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import type { Database } from "./schema.ts";

const pools = new WeakMap<Kysely<Database>, pg.Pool>();

/**
 * @param connectWithin How long to wait for a connection, new or from the pool, in milliseconds. Queries have no
 * time limit, because a batch of the largest size takes many seconds.
 */
export function connect(connectionString: string, connectWithin = 10_000): Kysely<Database> {
  // Postgres otherwise keeps the plan it first made for each foreign key check, often when the tables were nearly
  // empty, and then searches them row by row for every row of a large batch.
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: connectWithin,
    options: "-c plan_cache_mode=force_custom_plan",
  });
  // A dropped connection raises an "error" event, which ends the process if nothing listens for it.
  // The pool reports the drop of an idle connection, and replaces it.
  pool.on("error", (error) => console.error("A database connection dropped:", error.message));
  // The pool stops listening while a connection is in use. Whoever is using it learns of the drop from the
  // failed query, so there is nothing more to do here.
  pool.on("connect", (client) => client.on("error", () => {}));
  const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
  pools.set(db, pool);
  return db;
}

/**
 * Fails unless the database answers a query within the time given, which includes the wait for a connection.
 * Kysely cannot give up on a query, so this takes its connection from the pool itself.
 */
export async function ping(db: Kysely<Database>, within: number): Promise<void> {
  const pool = pools.get(db);
  if (!pool) throw new Error("Only a database from connect() can be pinged.");
  let client: pg.PoolClient | undefined;
  let expired = false;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The database did not answer within ${within} ms.`)), within);
  });
  const answer = async () => {
    const acquired = await pool.connect();
    // Nobody is waiting any more, and the connection was never used.
    if (expired) return acquired.release();
    client = acquired;
    await acquired.query("select 1");
  };
  try {
    await Promise.race([answer(), deadline]);
    client?.release();
  } catch (error) {
    expired = true;
    // Closes the connection: one still waiting for a reply is of no further use.
    client?.release(true);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
