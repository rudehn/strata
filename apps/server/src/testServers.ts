// Stand-ins for a database that can be reached but does not answer, and help with real connections, for tests.
import { once } from "node:events";
import { connect as openSocket, createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import pg from "pg";
import type { Database } from "./db/schema.ts";

async function listen(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

function closer(server: Server, sockets: Set<Socket>): () => Promise<void> {
  return async () => {
    for (const socket of sockets) socket.destroy();
    server.close();
    await once(server, "close");
  };
}

/** Whether nothing else listens on this port of this address. */
async function isFree(port: number, host: string): Promise<boolean> {
  const probe = createServer().listen(port, host);
  try {
    await once(probe, "listening");
  } catch {
    return false;
  }
  probe.close();
  await once(probe, "close");
  return true;
}

/**
 * The port got by listening on every address, or undefined if the candidate is taken. Linux says so where a program has
 * it on 127.0.0.1 alone, which a Mac does not. Asked for any port, there is no other to try: the error stands.
 */
async function listenedOn(candidate: number): Promise<number | undefined> {
  const probe = createServer().listen(candidate);
  try {
    await once(probe, "listening");
  } catch (error) {
    if (candidate === 0 || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    return undefined;
  }
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/**
 * A port for a server that listens on every address. One that another program has on 127.0.0.1 alone may be had too,
 * and requests sent there then reach that program, so it is asked for separately.
 */
export async function freePort(candidate = 0): Promise<number> {
  const port = await listenedOn(candidate);
  return port !== undefined && (await isFree(port, "127.0.0.1")) ? port : freePort();
}

/** Accepts connections and never says anything. */
export async function silentDatabase() {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.resume();
  });
  const port = await listen(server);
  return { url: `postgres://strata@127.0.0.1:${port}/strata`, close: closer(server, sockets) };
}

/**
 * Passes connections on to a database. After freeze(), the connections then open carry nothing more, ever, and new
 * ones are accepted and ignored until thaw().
 */
export async function freezableProxy(databaseUrl: string) {
  const target = new URL(databaseUrl);
  const clients = new Set<Socket>();
  const upstreams = new Set<Socket>();
  let frozen = false;
  const server = createServer((client) => {
    clients.add(client);
    client.on("error", () => {});
    client.on("close", () => clients.delete(client));
    if (frozen) {
      client.resume();
      return;
    }
    const upstream = openSocket(Number(target.port), target.hostname);
    upstreams.add(upstream);
    upstream.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  });
  const port = await listen(server);
  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String(port);
  const close = closer(server, clients);
  return {
    url: url.href,
    /** How many connections the database's client still holds open. */
    open: () => clients.size,
    freeze() {
      frozen = true;
      for (const client of clients) client.unpipe().resume();
      for (const upstream of upstreams) upstream.unpipe().destroy();
    },
    thaw() {
      frozen = false;
    },
    async close() {
      for (const upstream of upstreams) upstream.destroy();
      await close();
    },
  };
}

/**
 * A transaction half way through an edit: it holds the models and the edges, and has yet to reach the nodes, which
 * finish() does before it commits.
 */
export async function openWriter(databaseUrl: string) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query("begin");
  await client.query("select 1 from models for update");
  await client.query("delete from edges where false");
  return {
    async finish() {
      await client.query("delete from nodes where false");
      await client.query("commit");
      await client.end();
    },
  };
}

/** Waits until this many transactions are waiting for a lock. */
export async function lockWaits(db: Kysely<Database>, count: number): Promise<void> {
  for (;;) {
    const { rows } = await sql<{ waiting: number }>`
      select count(distinct pid)::int as waiting from pg_locks where not granted
    `.execute(db);
    if ((rows[0]?.waiting ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
