// The app under test: one server and one Postgres container, each on a free port. The server is a process running
// from this checkout, or the container image that STRATA_IMAGE names, run as locked down as it is meant to be.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { Network } from "testcontainers";

/** A made-up name, which the browser is told leads to this machine. */
export const TEST_HOST = "strata.test";
const SERVER = fileURLToPath(new URL("../apps/server/src/main.ts", import.meta.url));
const DIE_WITH_PARENT = new URL("die-with-parent.ts", import.meta.url);
const IMAGE = process.env.STRATA_IMAGE;

export interface Stack {
  url: string;
  /** The same server under a name that is not localhost, which a browser does not treat as secure over HTTP. */
  namedUrl: string;
  /** Empties the database. */
  reset(): Promise<void>;
  /** Keeps a copy of the database as it is, and gives what puts it back, as restoring a backup does. */
  backup(): Promise<() => Promise<void>>;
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

/** What to run for the server, and with what environment. It runs until it is sent SIGTERM. */
interface Command {
  file: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

const serverSettings = (databaseUrl: string, port: number) => ({
  DATABASE_URL: databaseUrl,
  PORT: String(port),
  ALLOWED_HOSTS: `localhost:${port},${TEST_HOST}:${port}`,
});

/** The server from this checkout, which serves the web app built in it. */
function fromCheckout(databaseUrl: string, port: number): Command {
  return {
    file: process.execPath,
    args: ["--import", DIE_WITH_PARENT.href, SERVER],
    env: { ...process.env, ...serverSettings(databaseUrl, port) },
  };
}

/**
 * The image's own command and health check, on a network with the database. Only what closes the server with this
 * process is added.
 */
function fromImage(image: string, network: string, databaseUrl: string, port: number): Command {
  const settings = {
    ...serverSettings(databaseUrl, port),
    NODE_OPTIONS: "--import=/harness/die-with-parent.ts",
  };
  return {
    file: "docker",
    args: [
      "run",
      "--rm",
      // Keeps the pipe to this process open inside the container. Signals sent to this command reach the server.
      "--interactive",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      `--network=${network}`,
      `--publish=127.0.0.1:${port}:${port}`,
      `--volume=${fileURLToPath(DIE_WITH_PARENT)}:/harness/die-with-parent.ts:ro`,
      ...Object.entries(settings).map(([name, value]) => `--env=${name}=${value}`),
      image,
    ],
  };
}

async function startServer({ file, args, env }: Command): Promise<() => Promise<void>> {
  // Nothing is sent down the first pipe: it is there to close when this process goes.
  const server = spawn(file, args, { env, stdio: ["pipe", "pipe", "inherit"] });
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
    const [code, signal] = (await exited) as [number | null, NodeJS.Signals | null];
    if (code !== 0) throw new Error(`The server did not stop cleanly: code ${String(code)}, signal ${String(signal)}.`);
  };
}

export async function startStack(): Promise<Stack> {
  const network = IMAGE ? await new Network().start() : undefined;
  const postgres = new PostgreSqlContainer("postgres:16.15-alpine");
  if (network) postgres.withNetwork(network).withNetworkAliases("database");
  const container = await postgres.start();
  const database = new pg.Client({ connectionString: container.getConnectionUri() });
  const port = await freePort();
  // A server in a container reaches the database across their network, not through this machine.
  const inNetwork = `postgres://${container.getUsername()}:${container.getPassword()}@database:5432/${container.getDatabase()}`;
  const stopServer = await startServer(
    IMAGE && network ? fromImage(IMAGE, network.getName(), inNetwork, port) : fromCheckout(container.getConnectionUri(), port),
  );
  await database.connect();
  // In an order that satisfies the foreign keys.
  const tables = ["models", "nodes", "edges", "changes"];
  return {
    url: `http://localhost:${port}`,
    namedUrl: `http://${TEST_HOST}:${port}`,
    async reset() {
      await database.query("truncate models cascade");
    },
    async backup() {
      await database.query("drop schema if exists backup cascade; create schema backup");
      for (const table of tables) await database.query(`create table backup.${table} as table ${table}`);
      return async () => {
        await database.query("truncate models cascade");
        for (const table of tables) await database.query(`insert into ${table} select * from backup.${table}`);
      };
    },
    async stop() {
      await database.end();
      await stopServer();
      await container.stop();
      await network?.stop();
    },
  };
}
