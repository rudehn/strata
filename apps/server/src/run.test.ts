import { once } from "node:events";
import { connect as openSocket, createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { following, gate, startLanguage } from "../../../e2e/language.ts";
import type { Config } from "./config.ts";
import { connect } from "./db/connect.ts";
import { migrate } from "./db/migrate.ts";
import { run } from "./run.ts";
import { freePort, lockWaits, openWriter, silentDatabase } from "./testServers.ts";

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

const config = async (databaseUrl: string): Promise<Config> => ({
  databaseUrl,
  port: await freePort(),
  allowedHosts: ["localhost"],
  agent: null,
});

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

  it("ends an answer that is under way on SIGTERM, and exits cleanly", async () => {
    const language = await startLanguage();
    const rest = gate();
    language.says([{ text: "Looking" }, { wait: rest.wait }]);
    const host = fakeHost();
    const port = await freePort();
    const agent = { provider: "openai-compatible", model: "scripted", baseUrl: `http://127.0.0.1:${language.port}/v1` } as const;
    const settings = { ...(await config(container.getConnectionUri())), port, allowedHosts: [`127.0.0.1:${port}`], agent };
    await run(settings, host, { stopWithin: 5000 });
    const url = `http://127.0.0.1:${port}/api/models`;
    const post = (path: string, body: unknown) =>
      fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const { id } = (await (await post("", { name: "Shop", description: "" })).json()) as { id: string };
    const messages = [{ id: "u1", role: "user", parts: [{ type: "text", text: "What is here?" }] }];
    const response = await post(`/${id}/chat`, { messages, proposal: null });
    const answering = following(response);
    await answering.until("Looking");
    const started = Date.now();

    host.signal("SIGTERM");
    const text = await answering.rest();

    expect(await host.exited).toBe(0);
    expect(Date.now() - started).toBeLessThan(2000);
    // The answer is not said to be over, so that the chat says it broke off.
    expect(text).not.toContain('"type":"finish"');
    expect(await language.requests[0]!.ended).toBe("given up");
    expect(error).not.toHaveBeenCalled();
    await language.stop();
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

    const running = run(settings, host, { lockWait: "60s" });
    await lockWaits(db, 1);
    await writer.finish();
    await running;

    expect((await health(settings.port)).status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
    host.signal("SIGTERM");
    expect(await host.exited).toBe(0);
    await db.destroy();
  });

  /** A database on which the step is still to be done, with a writer in the way of it. */
  async function busyDatabase() {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = container.getConnectionUri();
    const db = connect(url, 0);
    await migrate(db);
    await sql`alter table nodes alter column model_id set statistics -1`.execute(db);
    const writer = await openWriter(url);
    const count = async (query: ReturnType<typeof sql<{ count: number }>>) => (await query.execute(db)).rows[0]?.count;
    return {
      url,
      writer,
      /** How many are waiting for a lock. */
      waiting: () => count(sql`select count(*)::int as count from pg_locks where not granted`),
      /** How many tables have yet to have the step done. */
      undone: () =>
        count(sql`
          select count(*)::int as count from pg_attribute
          where attrelid in ('nodes'::regclass, 'edges'::regclass) and attname = 'model_id'
            and attstattarget is distinct from 0
        `),
      close: () => db.destroy(),
    };
  }

  it("tries the step again while it serves, if it was skipped at the start", async () => {
    const database = await busyDatabase();
    const host = fakeHost();
    await run(await config(database.url), host, { lockWait: "100ms", purgeEvery: 100 });
    expect(await database.undone()).toBe(1);

    await database.writer.finish();

    await expect.poll(database.undone, { timeout: 20_000 }).toBe(0);
    host.signal("SIGTERM");
    expect(await host.exited).toBe(0);
    await database.close();
  });

  it("never tries the step twice at once, and still stops while one is waiting", async () => {
    const database = await busyDatabase();
    const host = fakeHost();
    await run(await config(database.url), host, { lockWait: "2s", purgeEvery: 50 });
    await expect.poll(database.waiting, { timeout: 20_000 }).toBe(1);
    const seen: (number | undefined)[] = [];
    for (let look = 0; look < 20; look++) {
      seen.push(await database.waiting());
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(Math.max(...seen.map(Number))).toBe(1);

    host.signal("SIGTERM");

    expect(await host.exited).toBe(0);
    await database.writer.finish();
    await database.close();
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

  it("is not given a port that another program has on 127.0.0.1", async () => {
    const other = createServer().listen(0, "127.0.0.1");
    await once(other, "listening");
    const { port } = other.address() as AddressInfo;

    expect(await freePort(port)).not.toBe(port);

    other.close();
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
