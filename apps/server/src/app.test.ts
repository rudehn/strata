import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { connect as openSocket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { serve } from "@hono/node-server";
import type { ChangeResponse, ModelDocument, ModelSummary } from "@strata/core";
import { addNode, edge, id, node } from "@strata/core/testFixtures";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.ts";
import { connect } from "./db/connect.ts";
import { migrate } from "./db/migrate.ts";
import type { Database } from "./db/schema.ts";
import { ModelStore } from "./store/modelStore.ts";
import { freezableProxy, silentDatabase } from "./testServers.ts";

const HOST = "strata.example:8443";
const THEME_SCRIPT = "document.documentElement.dataset.theme = 'dark';";
const INDEX = `<!doctype html><title>Strata</title><script>${THEME_SCRIPT}</script>`;
const ASSET = `console.log(${JSON.stringify("a".repeat(2000))});`;
const SECRET = "outside the web folder";
const MISSING = "00000000-0000-4000-8000-000000000000";

let container: StartedPostgreSqlContainer;
let db: Kysely<Database>;
let folder: string;
let webRoot: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "strata-web-"));
  webRoot = join(folder, "web");
  await mkdir(join(webRoot, "assets"), { recursive: true });
  await writeFile(join(folder, "secret.txt"), SECRET);
  await writeFile(join(webRoot, "index.html"), INDEX);
  await writeFile(join(webRoot, "favicon.svg"), "<svg/>");
  await writeFile(join(webRoot, "assets", "index-abc123.js"), ASSET);
  container = await new PostgreSqlContainer("postgres:16.15-alpine").start();
  db = connect(container.getConnectionUri());
  await migrate(db);
}, 180_000);

afterAll(async () => {
  await db?.destroy();
  await container?.stop();
  await rm(folder, { recursive: true, force: true });
});

beforeEach(async () => {
  await sql`truncate models cascade`.execute(db);
  app = createApp({ store: new ModelStore(db), allowedHosts: [HOST, "Other.Example"], webRoot });
});

const request = (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  app.request(path, { ...init, headers: { host: HOST, ...init.headers } });

const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

const create = async (name = "Shop") => {
  const response = await post("/api/models", { name, description: "" });
  expect(response.status).toBe(201);
  return (await response.json()) as ModelSummary;
};

const read = async (model: string) => (await (await request(`/api/models/${model}`)).json()) as ModelDocument;

const changeRequest = (fields: Record<string, unknown> = {}) => ({
  batchId: randomUUID(),
  sessionId: randomUUID(),
  summary: "Add a node",
  operations: [addNode(1)],
  ...fields,
});

const errorOf = async (response: Response) =>
  ((await response.json()) as { error: { code: string; message: string; index?: number } }).error;

const expectError = async (response: Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  const error = await errorOf(response);
  expect(error).toMatchObject({ code, message: expect.any(String) as string });
  return error;
};

describe("GET /api/health", () => {
  it("answers 200 once the database has answered", async () => {
    expect((await request("/api/health")).status).toBe(200);
  });

  it("answers 503 when the database does not", async () => {
    const unreachable = connect("postgres://strata@127.0.0.1:1/strata");
    app = createApp({ store: new ModelStore(unreachable), allowedHosts: [HOST] });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expectError(await request("/api/health"), 503, "unavailable");
    log.mockRestore();
    await unreachable.destroy();
  });
});

describe("GET /api/health with a database that does not answer", () => {
  const check = async () => app.request("/api/health");

  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /**
   * Makes the checks and moves the clock by hand, so that how long they wait does not depend on how busy the machine
   * is: none may answer before 3 seconds are up, and all must have once they are.
   */
  async function answeredAt3Seconds(count: number): Promise<Response[]> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let answered = 0;
    const answers = Array.from({ length: count }, () =>
      check().then((answer) => {
        answered += 1;
        return answer;
      }),
    );
    await vi.advanceTimersByTimeAsync(2999);
    expect(answered).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    return Promise.all(answers);
  }

  it("answers 503 after 3 seconds when a new connection gets no reply", async () => {
    const database = await silentDatabase();
    const silent = connect(database.url);
    app = createApp({ store: new ModelStore(silent), allowedHosts: [HOST] });

    const [answer] = await answeredAt3Seconds(1);

    await expectError(answer!, 503, "unavailable");
    await database.close();
    await silent.destroy();
  }, 20_000);

  it("gives up its connection each time, so the pool is whole when the database answers again", async () => {
    const proxy = await freezableProxy(container.getConnectionUri());
    const proxied = connect(proxy.url);
    const store = new ModelStore(proxied);
    app = createApp({ store, allowedHosts: [HOST] });
    // Fill the pool, so that the checks start on connections that are already open.
    await Promise.all(Array.from({ length: 10 }, () => store.list()));
    proxy.freeze();

    // More checks than the pool has connections: the last must wait for one.
    const answers = await answeredAt3Seconds(12);

    expect(answers.map((answer) => answer.status)).toEqual(Array(12).fill(503));
    // The pool gives up on the connections it opened for those that waited after 10 seconds of its own.
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    proxy.thaw();
    await vi.waitFor(() => expect(proxy.open()).toBe(0), { timeout: 30_000 });
    expect((await check()).status).toBe(200);
    expect(await Promise.all(Array.from({ length: 10 }, () => store.list()))).toHaveLength(10);
    await proxied.destroy();
    await proxy.close();
  }, 60_000);
});

describe("over a real connection", () => {
  const start = async () => {
    const server = serve({ fetch: app.fetch, port: 0 });
    await once(server, "listening");
    return { server, port: (server.address() as AddressInfo).port };
  };

  it("does not report a client that leaves during an upload as a failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new ModelStore(db);
    const create = vi.spyOn(store, "create");
    app = createApp({ store, allowedHosts: [HOST] });
    const { server, port } = await start();
    const head = `POST /api/models HTTP/1.1\r\nHost: ${HOST}\r\nContent-Type: application/json\r\n`;

    for (const rest of ["Content-Length: 100\r\n\r\n{", "Transfer-Encoding: chunked\r\n\r\n1\r\n{\r\n"]) {
      const client = openSocket(port, "127.0.0.1");
      await once(client, "connect");
      client.write(head + rest);
      await new Promise((resolve) => setTimeout(resolve, 100));
      client.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(log).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    server.close();
    log.mockRestore();
  });

  // Sent as written: app.request and fetch would resolve the dots before the server saw them.
  it.each(["/..%2fsecret.txt", "/../secret.txt", "/..%5csecret.txt", "/assets/..%2f..%2fsecret.txt"])(
    "gives nothing from outside the web folder for %s",
    async (path) => {
      const { server, port } = await start();

      const body = await new Promise<string>((resolve, reject) => {
        get({ host: "127.0.0.1", port, path, headers: { host: HOST }, agent: false }, (response) => {
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => (text += chunk));
          response.on("end", () => resolve(text));
        }).on("error", reject);
      });

      expect(body).not.toContain(SECRET);
      server.close();
    },
  );
});

describe("models", () => {
  it("are created, listed and read", async () => {
    const model = await create();

    expect(model).toMatchObject({ name: "Shop", revision: 0, nodeCount: 0 });
    expect(await (await request("/api/models")).json()).toEqual([model]);
    expect(await read(model.id)).toEqual({
      id: model.id,
      name: "Shop",
      description: "",
      revision: 0,
      nodes: [],
      edges: [],
    });
  });

  it.each([
    ["a blank name", { name: " ", description: "" }],
    ["a long name", { name: "a".repeat(201), description: "" }],
    ["no description", { name: "Shop" }],
    ["a NUL in the description", { name: "Shop", description: "\0" }],
    ["an unknown field", { name: "Shop", description: "", owner: "Ada" }],
    ["broken JSON", "{"],
    ["no body", undefined],
  ])("are not created with %s", async (_, body) => {
    await expectError(await post("/api/models", body), 400, "malformed");
  });

  it("carry an ETag of their shape, revision and time of change, and are not sent again while it matches", async () => {
    const model = await create();
    const first = await request(`/api/models/${model.id}`);
    const tag = first.headers.get("etag")!;
    expect(tag).toBe(`"2-0-${Date.parse(model.updatedAt)}"`);
    expect(first.headers.get("cache-control")).toBe("no-cache");

    // Compression marks the tag as weak, and a browser sends it back that way.
    for (const header of [tag, `W/${tag}`, `"7", W/${tag}`]) {
      const again = await request(`/api/models/${model.id}`, { headers: { "if-none-match": header } });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe("");
    }

    await post(`/api/models/${model.id}/changes`, changeRequest());
    const later = await request(`/api/models/${model.id}`, { headers: { "if-none-match": tag } });
    expect(later.status).toBe(200);
    expect(later.headers.get("etag")).toMatch(/^"2-1-\d+"$/);
  });

  it("are sent in full to a browser that kept them before the response changed its shape", async () => {
    const model = await create();
    // The tag as it was made before it named a shape: the revision and time of change alone.
    const old = `W/"0-${Date.parse(model.updatedAt)}"`;

    const response = await request(`/api/models/${model.id}`, { headers: { "if-none-match": old } });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(await read(model.id));
  });

  it("have a new ETag at a revision they have been at before, as after restoring a backup", async () => {
    const model = await create();
    await post(`/api/models/${model.id}/changes`, changeRequest({ operations: [addNode(1)] }));
    const lost = (await request(`/api/models/${model.id}`)).headers.get("etag")!;

    // What restoring a backup from before that change leaves behind.
    await sql`delete from nodes; delete from changes; update models set revision = 0, updated_at = created_at`.execute(db);
    await post(`/api/models/${model.id}/changes`, changeRequest({ operations: [addNode(2)] }));

    const now = await request(`/api/models/${model.id}`, { headers: { "if-none-match": lost } });
    expect(now.status).toBe(200);
    expect(now.headers.get("etag")).not.toBe(lost);
    expect((await read(model.id)).nodes.map((item) => item.id)).toEqual([id(2)]);
  });

  it.each([MISSING, "nothing", "1"])("answer 404 for the id %s", async (model) => {
    await expectError(await request(`/api/models/${model}`), 404, "not-found");
    await expectError(await post(`/api/models/${model}/changes`, changeRequest()), 404, "not-found");
    await expectError(await post(`/api/models/${model}/duplicate`, { name: "Copy" }), 404, "not-found");
    await expectError(await request(`/api/models/${model}`, { method: "DELETE" }), 404, "not-found");
    await expectError(await post(`/api/trash/${model}/restore`), 404, "not-found");
  });

  it("are duplicated under a new name", async () => {
    const model = await create();
    await post(`/api/models/${model.id}/changes`, changeRequest());

    const response = await post(`/api/models/${model.id}/duplicate`, { name: "Copy" });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: "Copy", nodeCount: 1, revision: 0 });
    await expectError(await post(`/api/models/${model.id}/duplicate`, { name: "" }), 400, "malformed");
  });

  it("are moved to the trash and restored", async () => {
    const model = await create();

    const deleted = await request(`/api/models/${model.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
    expect(await (await request("/api/models")).json()).toEqual([]);
    expect(await (await request("/api/trash")).json()).toMatchObject([{ id: model.id }]);
    await expectError(await request(`/api/models/${model.id}`), 404, "not-found");

    expect((await post(`/api/trash/${model.id}/restore`)).status).toBe(204);
    expect(await (await request("/api/trash")).json()).toEqual([]);
    expect(await (await request("/api/models")).json()).toMatchObject([{ id: model.id }]);
    await expectError(await post(`/api/trash/${model.id}/restore`), 404, "not-found");
  });
});

describe("POST /api/models/:id/changes", () => {
  it("saves a connection sent without a color or a pattern as automatic", async () => {
    const model = await create();
    // As a tab opened before the update sends it.
    const { color, pattern, ...older } = edge(3, 1, 2);
    const operations = [addNode(1), addNode(2), { op: "addEdge", edge: older }];

    const response = await post(`/api/models/${model.id}/changes`, changeRequest({ operations }));

    expect(response.status).toBe(200);
    expect((await read(model.id)).edges).toStrictEqual([{ ...older, color, pattern }]);
  });

  it("records an accepted proposal as the Assistant's, and takes no other author", async () => {
    const model = await create();
    const path = `/api/models/${model.id}/changes`;

    expect((await post(path, changeRequest({ author: "Assistant" }))).status).toBe(200);
    await expectError(await post(path, changeRequest({ author: "Somebody" })), 400, "malformed");

    const changes = await db.selectFrom("changes").select("author").where("model_id", "=", model.id).execute();
    expect(changes).toEqual([{ author: "Assistant" }]);
  });

  it("applies a batch and answers with the new revision and what it did", async () => {
    const model = await create();

    const response = await post(`/api/models/${model.id}/changes`, changeRequest({ expectedRevision: 0 }));

    expect(response.status).toBe(200);
    const effects = [{ entity: "node", id: id(1), before: null, after: node(1) }];
    expect(await response.json()).toEqual({ revision: 1, effects });
    expect((await read(model.id)).nodes).toEqual([node(1)]);
  });

  it("answers a move with no more than what moved", async () => {
    const model = await create();
    const properties = { notes: { kind: "text", value: "x".repeat(10_000) } } as const;
    await post(`/api/models/${model.id}/changes`, changeRequest({ operations: [addNode(1, { properties })] }));
    const operations = [{ op: "updateNode", id: id(1), set: { x: 8, y: 16 } }];

    const response = await post(`/api/models/${model.id}/changes`, changeRequest({ batchId: id(50), operations }));

    const answer = await response.text();
    expect((JSON.parse(answer) as ChangeResponse).effects).toHaveLength(2);
    expect(answer.length).toBeLessThan(300);
  });

  it("answers 409 when the model has moved on", async () => {
    const model = await create();
    await post(`/api/models/${model.id}/changes`, changeRequest());

    const stale = changeRequest({ expectedRevision: 0, operations: [addNode(2)] });

    await expectError(await post(`/api/models/${model.id}/changes`, stale), 409, "stale");
  });

  it("answers 422 naming the operation that does not fit the model", async () => {
    const model = await create();
    const operations = [addNode(1), { op: "removeNode", id: id(2) }];

    const error = await expectError(
      await post(`/api/models/${model.id}/changes`, changeRequest({ operations })),
      422,
      "not-found",
    );

    expect(error.index).toBe(1);
    expect((await read(model.id)).revision).toBe(0);
  });

  it.each([
    ["a batch id that is no UUID", { batchId: "batch-1" }],
    ["a session id that is no UUID", { sessionId: "" }],
    ["a long summary", { summary: "a".repeat(201) }],
    ["a NUL in the summary", { summary: "a\0" }],
    ["half a character in the summary", { summary: "\ud800" }],
    ["a negative revision", { expectedRevision: -1 }],
    ["a fractional revision", { expectedRevision: 0.5 }],
    ["no operations", { operations: [] }],
    ["an unknown operation", { operations: [{ op: "dropModel" }] }],
    ["an unknown field on a node", { operations: [{ op: "addNode", node: { ...node(1), colour: "red" } }] }],
    ["an unknown field", { author: "Someone" }],
  ])("answers 400 to %s", async (_, fields) => {
    const model = await create();

    await expectError(await post(`/api/models/${model.id}/changes`, changeRequest(fields)), 400, "malformed");
    expect((await read(model.id)).revision).toBe(0);
  });

  it("takes a summary of exactly 200 characters", async () => {
    const model = await create();

    const response = await post(`/api/models/${model.id}/changes`, changeRequest({ summary: "a".repeat(200) }));

    expect(response.status).toBe(200);
  });
});

describe("a request that is cut off", () => {
  // 408, not 400: the change is not at fault, and whoever sent it tries again.
  it("is answered as one to send again", async () => {
    const model = await create();
    const body = new ReadableStream({ start: (controller) => controller.error(new Error("The client left.")) });
    // A stream is only sent with duplex set, which the type does not know of.
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: { host: HOST, "content-type": "application/json" },
      body,
      duplex: "half",
    };

    await expectError(await app.request(`/api/models/${model.id}/changes`, init), 408, "cut-off");
  });
});

describe("requests from elsewhere", () => {
  it("get 403 for a host that is not on the list, except to check health", async () => {
    for (const host of ["evil.example", "strata.example", "strata.example:80", ""]) {
      await expectError(await request("/api/models", { headers: { host } }), 403, "forbidden-host");
      await expectError(await request("/", { headers: { host } }), 403, "forbidden-host");
      expect((await request("/api/health", { headers: { host } })).status).toBe(200);
    }
    expect((await request("/api/models", { headers: { host: "STRATA.example:8443" } })).status).toBe(200);
    expect((await request("/api/models", { headers: { host: "other.example" } })).status).toBe(200);
  });

  it("may not write from an origin that is not on the list", async () => {
    const body = { name: "Shop", description: "" };

    for (const origin of ["https://evil.example", "https://strata.example", "null", "nonsense"]) {
      await expectError(await post("/api/models", body, { origin }), 403, "forbidden-origin");
      await expectError(
        await request(`/api/models/${MISSING}`, { method: "DELETE", headers: { origin } }),
        403,
        "forbidden-origin",
      );
    }
    expect((await post("/api/models", body, { origin: `https://${HOST}` })).status).toBe(201);
    expect((await request("/api/models", { headers: { origin: "https://evil.example" } })).status).toBe(200);
  });

  it("must send writes with a body as JSON", async () => {
    const body = JSON.stringify({ name: "Shop", description: "" });

    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""]) {
      const response = await request("/api/models", { method: "POST", headers: { "content-type": type }, body });
      await expectError(response, 415, "unsupported-media-type");
    }
    expect((await post("/api/models", body, { "content-type": "Application/JSON; charset=utf-8" })).status).toBe(201);
  });

  it("may not send more than 32 MB", async () => {
    const limit = 32 * 1024 * 1024;
    const body = JSON.stringify({ name: "Shop", description: "" });

    expect((await post("/api/models", body.padEnd(limit))).status).toBe(201);
    await expectError(await post("/api/models", body.padEnd(limit + 1)), 413, "too-large");
  });
});

describe("unexpected errors", () => {
  it("answer 500 without detail, and are logged without the request body", async () => {
    const store = new ModelStore(db);
    vi.spyOn(store, "create").mockRejectedValue(new Error("password authentication failed"));
    app = createApp({ store, allowedHosts: [HOST] });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await post("/api/models", { name: "Secret plans", description: "" });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "internal", message: "Something went wrong on the server." },
    });
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls.join()).toContain("password authentication failed");
    expect(log.mock.calls.join()).not.toContain("Secret plans");
    log.mockRestore();
  });
});

describe("the web app", () => {
  it.each(["/", "/index.html", "/trash", `/models/${MISSING}`])(
    "answers %s with index.html, which is not cached",
    async (path) => {
      const response = await request(path);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(await response.text()).toBe(INDEX);
    },
  );

  // A tab left open over a deploy asks for files that are gone. A page in their place would be taken for the file.
  it.each(["/assets/layoutWorker-old123.js", "/assets/gone.css"])("has nothing at %s, and that is not to be kept", async (path) => {
    const response = await request(path);

    await expectError(response, 404, "not-found");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("serves hashed assets to be kept forever, and other files to be checked again", async () => {
    const asset = await request("/assets/index-abc123.js");
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await asset.text()).toBe(ASSET);

    const icon = await request("/favicon.svg");
    expect(icon.headers.get("cache-control")).toBe("no-cache");
    expect(await icon.text()).toBe("<svg/>");
  });

  it("compresses what it sends", async () => {
    const response = await request("/assets/index-abc123.js", { headers: { "accept-encoding": "gzip, br" } });

    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(await response.arrayBuffer()).toString()).toBe(ASSET);

    const api = await request("/api/models", { headers: { "accept-encoding": "gzip" } });
    expect(api.headers.get("content-encoding")).toBe("gzip");
  });

  it.each(["/", "/assets/index-abc123.js", "/api/models", "/api/nothing"])(
    "protects %s with a content security policy and nosniff",
    async (path) => {
      const { headers } = await request(path);
      const policy = headers.get("content-security-policy") ?? "";
      const hash = createHash("sha256").update(THEME_SCRIPT).digest("base64");

      expect(policy).toContain(`script-src 'self' 'sha256-${hash}';`);
      expect(policy).toContain("frame-ancestors 'none'");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
    },
  );

  it.each(["/api", "/api/nothing", "/api/models/x/y/z"])("has nothing at %s", async (path) => {
    await expectError(await request(path), 404, "not-found");
    await expectError(await post(path, {}), 404, "not-found");
  });

  it("takes no writes outside the API", async () => {
    await expectError(await post("/trash", {}), 404, "not-found");
  });

  it("is left out when there is none, and the API works alone", async () => {
    app = createApp({ store: new ModelStore(db), allowedHosts: [HOST] });

    await create();
    const response = await request("/");
    await expectError(response, 404, "not-found");
    expect(response.headers.get("content-security-policy")).toContain("script-src 'self';");
  });
});
