// The app under test: one server process and one Postgres container, each on a free port.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";

/** A made-up name, which the browser is told leads to this machine. */
export const TEST_HOST = "strata.test";
const SERVER = fileURLToPath(new URL("../apps/server/src/main.ts", import.meta.url));
const DIE_WITH_PARENT = new URL("die-with-parent.ts", import.meta.url).href;

export interface Stack {
  url: string;
  /** The same server under a name that is not localhost, which a browser does not treat as secure over HTTP. */
  namedUrl: string;
  /** Empties the database. */
  reset(): Promise<void>;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0);
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/**
 * Runs the server from this checkout, which serves the web app built in it. To test a container image instead,
 * replace this with one that runs the image with the same settings.
 */
async function startServer(databaseUrl: string, port: number): Promise<() => Promise<void>> {
  const server = spawn(process.execPath, ["--import", DIE_WITH_PARENT, SERVER], {
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(port), ALLOWED_HOSTS: `localhost:${port},${TEST_HOST}:${port}` },
    // Nothing is sent down the first pipe: it is there to close when this process goes.
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = once(server, "exit");
  const listening = new Promise<void>((resolve) => {
    createInterface({ input: server.stdout }).on("line", (line) => {
      if (line.startsWith("Listening on port")) resolve();
    });
  });
  await Promise.race([
    listening,
    exited.then(([code]) => {
      throw new Error(`The server stopped with code ${String(code)} before it was listening.`);
    }),
  ]);
  return async () => {
    server.kill("SIGTERM");
    await exited;
  };
}

export async function startStack(): Promise<Stack> {
  const container = await new PostgreSqlContainer("postgres:16.15-alpine").start();
  const database = new pg.Client({ connectionString: container.getConnectionUri() });
  const port = await freePort();
  const stopServer = await startServer(container.getConnectionUri(), port);
  await database.connect();
  return {
    url: `http://localhost:${port}`,
    namedUrl: `http://${TEST_HOST}:${port}`,
    async reset() {
      await database.query("truncate models cascade");
    },
    async stop() {
      await database.end();
      await stopServer();
      await container.stop();
    },
  };
}
