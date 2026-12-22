import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/connect.ts";
import { migrate } from "./db/migrate.ts";
import { ModelStore } from "./store/modelStore.ts";

const PURGE_EVERY = 24 * 60 * 60 * 1000;

const config = readConfig(process.env);
const db = connect(config.databaseUrl);
await migrate(db);
const store = new ModelStore(db);

async function purge(): Promise<void> {
  try {
    const count = await store.purge(new Date());
    if (count > 0) console.log(`Purged models that had been in the trash for over 30 days: ${count}.`);
  } catch (error) {
    console.error("The trash could not be purged:", error);
  }
}
await purge();
const purging = setInterval(() => void purge(), PURGE_EVERY);

const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
const webRoot = existsSync(`${webDist}/index.html`) ? webDist : undefined;
const app = createApp({ store, allowedHosts: config.allowedHosts, webRoot });
const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => console.log(`Listening on port ${port}.`));

function stop(): void {
  clearInterval(purging);
  // Takes no new connections, and calls back once every connection has closed.
  server.close(() => void db.destroy());
  // A connection kept alive by its client would otherwise hold the server open after its last answer.
  if ("closeIdleConnections" in server) setInterval(() => server.closeIdleConnections(), 100).unref();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
