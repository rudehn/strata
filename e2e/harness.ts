// The app under test: one server and one Postgres container, each on a free port. The server is a process running
// from this checkout, or the container image that STRATA_IMAGE names, run as locked down as it is meant to be.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { Network } from "testcontainers";
import { freePort } from "../apps/server/src/testServers.ts";
import { startLanguage } from "./language.ts";
import type { Language } from "./language.ts";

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
  /** What answers in the chat, or undefined where the server was started without a chat. */
  language: Language | undefined;
  /** Where the app says that what is written goes: the language model's host and port, as the server reaches it. */
  sentTo: string | undefined;
}

/** What to run for the server, and with what environment. It runs until it is sent SIGTERM. */
interface Command {
  file: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

/**
 * All of them, the chat's too, so that none is taken from the environment the tests are run in: a real key there must
 * never be used.
 */
const serverSettings = (databaseUrl: string, port: number, languageUrl: string | undefined) => ({
  DATABASE_URL: databaseUrl,
  PORT: String(port),
  ALLOWED_HOSTS: `localhost:${port},${TEST_HOST}:${port}`,
  AGENT_PROVIDER: languageUrl ? "openai-compatible" : "",
  AGENT_BASE_URL: languageUrl ?? "",
  AGENT_MODEL: "scripted",
  AGENT_API_KEY: "",
});

/** The server from this checkout, which serves the web app built in it. */
function fromCheckout(settings: Record<string, string>): Command {
  return {
    file: process.execPath,
    args: ["--import", DIE_WITH_PARENT.href, SERVER],
    env: { ...process.env, ...settings },
  };
}

/**
 * The image's own command and health check, on a network with the database. Only what closes the server with this
 * process is added.
 */
function fromImage(image: string, network: string, port: number, server: Record<string, string>): Command {
  const settings = {
    ...server,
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
      // How the container reaches the scripted language model, which runs beside it.
      "--add-host=host.docker.internal:host-gateway",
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

/** An interface of this machine that is up and has an address it is still checking nobody else has, with its state. */
async function addressPending(): Promise<string | undefined> {
  // Only Linux says, and only there are a container's interfaces the browser's own.
  const addresses = await readFile("/proc/net/if_inet6", "utf8").catch(() => "");
  for (const line of addresses.split("\n")) {
    const [, , , , flags, name] = line.trim().split(/\s+/);
    // Tentative, and not given up on as taken.
    if (!name || (Number.parseInt(flags!, 16) & 0x48) !== 0x40) continue;
    const state = (await readFile(`/sys/class/net/${name}/operstate`, "utf8").catch(() => "down")).trim();
    // Neither it nor what it lies on can carry anything, so the check does not start.
    if (state !== "down" && state !== "lowerlayerdown") return `${name} (${state})`;
  }
  return undefined;
}

/**
 * Waits until the interfaces that containers bring have their addresses. On Linux one comes a second or two after its
 * container has started, and Chromium then drops whatever it is loading, with net::ERR_NETWORK_CHANGED.
 *
 * Some interfaces of a machine's own never finish, so after 10 s it says which one and goes on.
 */
async function networkAtRest(): Promise<void> {
  const deadline = Date.now() + 10_000;
  let pending: string | undefined;
  while ((pending = await addressPending())) {
    if (Date.now() >= deadline) {
      console.warn(`Going on, though ${pending} has an address still being checked after 10 s.`);
      return;
    }
    await setTimeout(50);
  }
}

export async function startStack({ chat = true } = {}): Promise<Stack> {
  const network = IMAGE ? await new Network().start() : undefined;
  const postgres = new PostgreSqlContainer("postgres:16.15-alpine");
  if (network) postgres.withNetwork(network).withNetworkAliases("database");
  const container = await postgres.start();
  const database = new pg.Client({ connectionString: container.getConnectionUri() });
  const port = await freePort();
  // A server in a container reaches the database across their network, not through this machine.
  const inNetwork = `postgres://${container.getUsername()}:${container.getPassword()}@database:5432/${container.getDatabase()}`;
  // A container comes in from outside this machine's own address.
  const language = chat ? await startLanguage(IMAGE ? "0.0.0.0" : "127.0.0.1") : undefined;
  const languageUrl = language && `http://${IMAGE ? "host.docker.internal" : "127.0.0.1"}:${language.port}/v1`;
  const stopServer = await startServer(
    IMAGE && network
      ? fromImage(IMAGE, network.getName(), port, serverSettings(inNetwork, port, languageUrl))
      : fromCheckout(serverSettings(container.getConnectionUri(), port, languageUrl)),
  );
  await database.connect();
  // Every container the run starts is up now, and no page is open yet.
  await networkAtRest();
  // In an order that satisfies the foreign keys.
  const tables = ["models", "nodes", "edges", "changes"];
  return {
    language,
    sentTo: languageUrl && new URL(languageUrl).host,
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
      await language?.stop();
      await container.stop();
      await network?.stop();
    },
  };
}
