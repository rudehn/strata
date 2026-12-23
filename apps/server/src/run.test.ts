import { once } from "node:events";
import { connect as openSocket, createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { connect } from "./db/connect.ts";
import { migrate } from "./db/migrate.ts";
import { run } from "./run.ts";
import { lockWaits, openWriter, silentDatabase } from "./testServers.ts";

let container: StartedPostgreSqlContainer;
let error: MockInstance;

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:16.15-alpine").start();
}, 180_000);

afterAll(async () => {
  await container?.stop();
});

beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

/** Stands in for the process: keeps the signal handlers and records the exit code instead of exiting. */
function fakeHost() {
  const handlers = new Map<string, () => void>();
  let exited: (code: number) => void;
  const exit = new Promise<number>((resolve) => (exited = resolve));
  return {
    once: (signal: string, handler: () => void) => void handlers.set(signal, handler),
    exit: (code: number) => exited(code),
    exited: exit,
    signal: (name: string) => handlers.get(name)?.(),
  };
}

const freePort = async () => {
  const server = createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
};

const config = async (databaseUrl: string) => ({ databaseUrl, port: await freePort(), allowedHosts: ["localhost"] });

const health = (port: number) => fetch(`http://127.0.0.1:${port}/api/health`);

describe("run", () => {
  it("serves once the database is up to date, and exits cleanly on SIGTERM", async () => {
    const host = fakeHost();
    const settings = await config(container.getConnectionUri());

    await run(settings, host);
    expect((await health(settings.port)).status).toBe(200);
    host.signal("SIGTERM");

    expect(await host.exited).toBe(0);
    await expect(health(settings.port)).rejects.toThrow();
  });

  it("exits within the deadline while a request is stalled, and says so", async () => {
    const host = fakeHost();
    const settings = await config(container.getConnectionUri());
    await run(settings, host, { stopWithin: 500 });
    const client = openSocket(settings.port, "127.0.0.1");
    client.on("error", () => {});
    client.write(
      "POST /api/models HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{",
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = Date.now();

    host.signal("SIGTERM");

    expect(await host.exited).toBe(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(450);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(error.mock.calls.join()).toContain("unanswered");
    client.destroy();
  });

  it("starts while another writer holds the tables, and leaves its edit be", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = container.getConnectionUri();
    const db = connect(url, 0);
    await migrate(db);
    // As a database from before this server: the step is still to be done.
    await sql`alter table nodes alter column model_id set statistics -1`.execute(db);
    const writer = await openWriter(url);
    const host = fakeHost();
    const settings = await config(url);

    const running = run(settings, host);
    await lockWaits(db, 1);
    await writer.finish();
    await running;

    expect((await health(settings.port)).status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
    host.signal("SIGTERM");
    expect(await host.exited).toBe(0);
    await db.destroy();
  });

  it("gives up on a database that does not answer, and says why", async () => {
    const database = await silentDatabase();
    const host = fakeHost();

    await run(await config(database.url), host, { connectWithin: 300 });

    expect(await host.exited).toBe(1);
    expect(error.mock.calls.join()).toMatch(/Could not start.*timeout/s);
    await database.close();
  });

  it("stops on SIGTERM while it is still waiting for the database", async () => {
    const database = await silentDatabase();
    const host = fakeHost();
    const running = run(await config(database.url), host, { connectWithin: 2000 });

    host.signal("SIGTERM");

    expect(await host.exited).toBe(0);
    await database.close();
    await running;
  });

  it("exits when its port is taken", async () => {
    const taken = createServer().listen(0);
    await once(taken, "listening");
    const host = fakeHost();
    const { port } = taken.address() as AddressInfo;

    await run({ ...(await config(container.getConnectionUri())), port }, host);

    expect(await host.exited).toBe(1);
    taken.close();
  });
});
