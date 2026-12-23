import { describe, expect, it, vi } from "vitest";
import { fakeServer, summary } from "../fakeServer.ts";
import { api, ApiError } from "./client.ts";

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => expect.fail("The request succeeded."),
    (error: unknown) => {
      expect(error).toBeInstanceOf(ApiError);
      const { status, code, message, index } = error as ApiError;
      return { status, code, message, index };
    },
  );

describe("api", () => {
  it("sends every POST as JSON, the bodyless restore too", async () => {
    const sent = fakeServer({
      "POST /api/models": { status: 201, body: summary() },
      "POST /api/models/m1/duplicate": { status: 201, body: summary() },
      "POST /api/models/m1/changes": { body: { revision: 1, effects: [] } },
      "POST /api/trash/m1/restore": { status: 204 },
    });
    const change = { batchId: "b", sessionId: "s", summary: "Edit", operations: [] };

    await api.createModel({ name: "Shop", description: "" });
    await api.duplicateModel("m1", { name: "Shop copy" });
    expect(await api.changeModel("m1", change)).toEqual({ revision: 1, effects: [] });
    await api.restoreModel("m1");

    expect(sent.map(({ type }) => type)).toEqual(Array(4).fill("application/json"));
    expect(sent.map(({ body }) => body)).toEqual([
      { name: "Shop", description: "" },
      { name: "Shop copy" },
      change,
      undefined,
    ]);
  });

  it("reads and deletes by the model's address", async () => {
    const sent = fakeServer({
      "GET /api/models": { body: [summary()] },
      "GET /api/trash": { body: [] },
      "GET /api/models/a%2Fb": { body: {} },
      "DELETE /api/models/m1": { status: 204 },
    });

    expect(await api.listModels()).toEqual([summary()]);
    await api.listTrash();
    await api.getModel("a/b");
    await api.deleteModel("m1");

    expect(sent).toHaveLength(4);
  });

  // What a gateway in front of the server may say, which is not to be taken for the server's own answer.
  it.each([
    [401, { statusCode: 401, error: "Unauthorized", message: "x" }],
    [404, { error: "Not Found" }],
    [400, { error: "Bad Request" }],
  ])("takes a %i in JSON from something in between as unexpected", async (status, body) => {
    fakeServer({ "POST /api/models/m1/changes": { status, body } });
    const change = { batchId: "b", sessionId: "s", summary: "Edit", operations: [] };

    expect(await failure(api.changeModel("m1", change))).toMatchObject({ status, code: "unexpected" });
  });

  it("throws what the server says went wrong", async () => {
    fakeServer({
      "POST /api/models/m1/changes": {
        status: 422,
        body: { error: { code: "no-such-node", message: "There is no such node.", index: 2 } },
      },
    });

    const change = { batchId: "b", sessionId: "s", summary: "Edit", operations: [] };

    expect(await failure(api.changeModel("m1", change))).toEqual({
      status: 422,
      code: "no-such-node",
      message: "There is no such node.",
      index: 2,
    });
  });

  it("uses status 0 when the server cannot be reached", async () => {
    fakeServer({ "GET /api/models": "offline" });

    expect(await failure(api.listModels())).toMatchObject({ status: 0, code: "network" });
  });

  it("copes with an answer that is not the server's, such as a proxy's error page", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<h1>Bad gateway</h1>", { status: 502 })));
    expect(await failure(api.listModels())).toMatchObject({ status: 502, code: "unexpected" });

    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<h1>Sign in</h1>")));
    expect(await failure(api.listModels())).toMatchObject({ status: 200, code: "unexpected" });
  });

  it("gives up on reading and saving a model after a minute and the time to send it, and on nothing else", async () => {
    const times: number[] = [];
    const aborted = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      times.push(ms);
      return aborted.signal;
    });
    fakeServer({ "GET /api/models/m1": "silent", "POST /api/models/m1/changes": "silent" });
    // Two bytes to a character, 64 KB and a little, which the slowest link allowed for takes over 2 seconds to send.
    const change = { batchId: "b", sessionId: "s", summary: "é".repeat(32_000), operations: [] };
    const bytes = new TextEncoder().encode(JSON.stringify(change)).length;

    const reading = failure(api.getModel("m1"));
    const saving = failure(api.changeModel("m1", change));
    aborted.abort();

    expect(await reading).toMatchObject({ status: 0, code: "network" });
    expect(await saving).toMatchObject({ status: 0, code: "network" });
    expect(times).toEqual([60_000, 60_000 + Math.ceil(bytes / 32)]);
    expect(times[1]).toBeGreaterThan(62_000);
  });
});
