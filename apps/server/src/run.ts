import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import type { ServerType } from "@hono/node-server";
import { createAgent } from "@strata/agent";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { connect } from "./db/connect.ts";
import { migrate } from "./db/migrate.ts";
import { forgetModelStatistics } from "./db/plannerStatistics.ts";
import { ModelStore } from "./store/modelStore.ts";

const PURGE_EVERY = 24 * 60 * 60 * 1000;
// Docker kills a container 10 seconds after SIGTERM. Leaves time to be gone well within 8.
const STOP_WITHIN = 7500;

/** What the server needs of its process. */
export interface Host {
  once(signal: "SIGTERM" | "SIGINT", handler: () => void): unknown;
  exit(code: number): unknown;
}

interface Limits {
  stopWithin?: number;
  connectWithin?: number;
  /** Time between one purge and the next, in milliseconds. */
  purgeEvery?: number;
  /** How long to wait for tables in use before leaving a step for later, as Postgres writes a duration. */
  lockWait?: string;
}

/** The messages of an error and of what caused it. */
function reasons(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const own = error.message || error.name;
  return error.cause === undefined ? own : `${own.replace(/\.$/, "")}: ${reasons(error.cause)}`;
}

/**
 * Brings the database up to date, then serves until told to stop. Returns once it is listening, or once it has
 * given up and asked the host to exit.
 */
export async function run(config: Config, host: Host, limits: Limits = {}): Promise<void> {
  const { stopWithin = STOP_WITHIN, connectWithin, purgeEvery = PURGE_EVERY, lockWait } = limits;
  const db = connect(config.databaseUrl, connectWithin);
  const store = new ModelStore(db);
  let server: ServerType | undefined;
  let purging: NodeJS.Timeout | undefined;
  let stopping = false;
  let upkeepRuns = false;
  // An answer can take minutes, and would keep the server from closing.
  const answering = new AbortController();

  function stop(): void {
    if (stopping) return;
    stopping = true;
    // Still starting, so there is nothing to finish. A migration cut short is rolled back.
    if (!server) {
      host.exit(0);
      return;
    }
    clearInterval(purging);
    answering.abort();
    setTimeout(() => {
      console.error(`Stopping took over ${stopWithin} ms, so some requests are left unanswered.`);
      host.exit(1);
    }, stopWithin).unref();
    // Takes no new connections, and calls back once every connection has closed.
    server.close(() => void db.destroy().then(() => host.exit(0)));
    // A connection kept alive by its client would otherwise hold the server open after its last answer.
    if ("closeIdleConnections" in server) {
      const open = server;
      setInterval(() => open.closeIdleConnections(), 100).unref();
    }
  }
  // Before anything slow: as the first process in a container, one with no handler ignores SIGTERM.
  host.once("SIGTERM", stop);
  host.once("SIGINT", stop);

  async function purge(): Promise<void> {
    try {
      const count = await store.purge(new Date());
      if (count > 0) console.log(`Purged models that had been in the trash for over 30 days: ${count}.`);
    } catch (error) {
      console.error("The trash could not be purged:", error);
    }
  }

  /** What is done at the start and then once a day, never twice at once. */
  async function upkeep(): Promise<void> {
    if (upkeepRuns) return;
    upkeepRuns = true;
    await purge();
    // A start that found the tables in use left this undone. It does nothing once done.
    if (!stopping) await forgetModelStatistics(db, lockWait);
    upkeepRuns = false;
  }

  try {
    await migrate(db, lockWait);
    if (stopping) return await db.destroy();
    const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
    const webRoot = existsSync(`${webDist}/index.html`) ? webDist : undefined;
    const agent = config.agent ? createAgent(config.agent) : undefined;
    const app = createApp({ store, allowedHosts: config.allowedHosts, webRoot, agent, stopping: answering.signal });
    server = await new Promise<ServerType>((resolve, reject) => {
      const starting: ServerType = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
        console.log(`Listening on port ${port}.`);
        resolve(starting);
      });
      starting.once("error", reject);
    });
    void upkeep();
    purging = setInterval(() => void upkeep(), purgeEvery);
  } catch (error) {
    if (!stopping) {
      console.error(`Could not start: ${reasons(error)}`);
      host.exit(1);
    }
    await db.destroy();
  }
}
