import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { ModelDocument, ModelSummary } from "@strata/core";
import { addNode, id, node } from "@strata/core/testFixtures";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.ts";
import { connect } from "./db/connect.ts";
import { migrate } from "./db/migrate.ts";
import type { Database } from "./db/schema.ts";
import { ModelStore } from "./store/modelStore.ts";

const HOST = "strata.example:8443";
const THEME_SCRIPT = "document.documentElement.dataset.theme = 'dark';";
const INDEX = `<!doctype html><title>Strata</title><script>${THEME_SCRIPT}</script>`;
const ASSET = `console.log(${JSON.stringify("a".repeat(2000))});`;
const MISSING = "00000000-0000-4000-8000-000000000000";

let container: StartedPostgreSqlContainer;
let db: Kysely<Database>;
let webRoot: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), "strata-web-"));
  await mkdir(join(webRoot, "assets"));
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
  await rm(webRoot, { recursive: true, force: true });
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

  it("carry their revision as an ETag, and are not sent again while it matches", async () => {
    const model = await create();
    const first = await request(`/api/models/${model.id}`);
    expect(first.headers.get("etag")).toBe('"0"');
    expect(first.headers.get("cache-control")).toBe("no-cache");

    // Compression marks the tag as weak, and a browser sends it back that way.
    for (const tag of ['"0"', 'W/"0"', '"7", W/"0"']) {
      const again = await request(`/api/models/${model.id}`, { headers: { "if-none-match": tag } });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe("");
    }

    await post(`/api/models/${model.id}/changes`, changeRequest());
    const later = await request(`/api/models/${model.id}`, { headers: { "if-none-match": '"0"' } });
    expect(later.status).toBe(200);
    expect(later.headers.get("etag")).toBe('"1"');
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
  it("applies a batch and answers with the new revision", async () => {
    const model = await create();

    const response = await post(`/api/models/${model.id}/changes`, changeRequest({ expectedRevision: 0 }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revision: 1 });
    expect((await read(model.id)).nodes).toEqual([node(1)]);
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
  it.each(["/", "/index.html", "/trash", `/models/${MISSING}`, "/assets/gone.js", "/%2e%2e/%2e%2e/etc/passwd"])(
    "answers %s with index.html, which is not cached",
    async (path) => {
      const response = await request(path);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(await response.text()).toBe(INDEX);
    },
  );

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
