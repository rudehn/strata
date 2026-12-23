import type { ChangeRequest, ChangeResponse } from "@strata/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { createSaver } from "./saver.ts";
import type { Outbox, Saver } from "./saver.ts";

interface Batch {
  id: string;
  text?: string;
  expected?: boolean;
}

const request = ({ id, text = "", expected }: Batch, ahead = 0): ChangeRequest => ({
  batchId: id,
  sessionId: "s",
  summary: text,
  operations: [],
  ...(expected && { expectedRevision: ahead }),
});

let savers: Saver<Batch>[] = [];

/** A saver with an outbox that answers as told, one answer per request, and then succeeds. */
function start(...answers: (ApiError | "never" | { body: unknown })[]) {
  const sent: { id: string; at: number; keepalive: boolean; bytes: number }[] = [];
  const events: string[] = [];
  const outbox: Outbox<Batch> = {
    prepare: () => Promise.resolve(),
    write: request,
    sent: () => {},
    send: (body, options) => {
      sent.push({
        id: body.batchId,
        at: Date.now(),
        keepalive: options?.keepalive ?? false,
        bytes: new TextEncoder().encode(JSON.stringify(body)).length,
      });
      const answer = answers.shift();
      if (answer === "never") return new Promise(() => {});
      if (answer instanceof ApiError) return Promise.reject(answer);
      if (answer) return Promise.resolve(answer.body as ChangeResponse);
      return Promise.resolve({ revision: sent.length, effects: [] });
    },
    saved: (batch) => events.push(`saved ${batch.id}`),
    skipped: (batch) => events.push(`skipped ${batch.id}`),
    outdated: (batch) => events.push(`outdated ${batch.id}`),
    refused: (error, lost) => events.push(`refused ${error.status} ${lost.map(({ id }) => id).join()}`),
    changed: () => {},
  };
  const saver = createSaver(outbox);
  savers.push(saver);
  return { saver, sent, events };
}

const network = () => new ApiError(0, "network", "Offline.");
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const leave = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
});

afterEach(() => {
  for (const saver of savers) saver.dispose();
  savers = [];
  vi.useRealTimers();
});

describe("saver", () => {
  it("retries after 1, 2, 4, 8 and then every 15 seconds", async () => {
    const { saver, sent } = start(...Array.from({ length: 7 }, network));

    saver.add({ id: "a" });
    await settle(60_000);

    expect(sent.map(({ at }) => at / 1000)).toEqual([0, 1, 3, 7, 15, 30, 45, 60]);
    expect(saver.state).toBe("saved");
  });

  it.each(["forbidden-host", "forbidden-origin"])(
    "keeps what a 403 %s turned away, and sends it once the server takes it",
    async (code) => {
      const forbidden = () => new ApiError(403, code, "Not set up for this address.");
      const { saver, sent, events } = start(forbidden(), forbidden());

      saver.add({ id: "a" });
      saver.add({ id: "b" });
      await settle();

      expect(saver.state).toBe("blocked");
      expect(events).toEqual([]);
      expect(leave()).toBe(true);
      await settle(3000);
      expect(sent.map(({ id }) => id)).toEqual(["a", "a", "a", "b"]);
      expect(events).toEqual(["saved a", "saved b"]);
      expect(saver.state).toBe("saved");
    },
  );

  it("tries at once when the browser is back online, and starts the delays over", async () => {
    const { saver, sent } = start(network(), network(), network());
    saver.add({ id: "a" });
    await settle(1500);

    window.dispatchEvent(new Event("online"));
    await settle(1000);

    expect(sent.map(({ at }) => at)).toEqual([0, 1000, 1500, 2500]);
  });

  it.each([
    ["a server error", new ApiError(500, "internal", "")],
    ["a time-out", new ApiError(408, "unexpected", "")],
    ["too many requests", new ApiError(429, "unexpected", "")],
    ["an answer that is not the server's", new ApiError(403, "unexpected", "")],
    ["a page where an answer should be", new ApiError(200, "unexpected", "")],
  ])("keeps the batch after %s", async (_what, error) => {
    const { saver, events } = start(error);

    saver.add({ id: "a" });
    await settle(1000);

    expect(events).toEqual(["saved a"]);
  });

  it.each([undefined, null, {}, { revision: 1 }, { effects: [] }, { revision: "1", effects: [] }])(
    "keeps the batch when the answer is %j",
    async (body) => {
      const { saver, events, sent } = start({ body });

      saver.add({ id: "a" });
      await settle();
      expect(saver.state).toBe("offline");
      await settle(1000);

      expect(events).toEqual(["saved a"]);
      expect(sent).toHaveLength(2);
    },
  );

  it("reports a fault in the outbox, and goes on with what is queued", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const fault = new TypeError("A fault.");
    const { saver, events, sent } = start();
    const saved = vi.spyOn(events, "push").mockImplementationOnce(() => {
      throw fault;
    });

    saver.add({ id: "a" });
    saver.add({ id: "b" });
    await settle(1000);

    expect(reported).toHaveBeenCalledExactlyOnceWith(fault);
    expect(sent.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(saved).toHaveBeenCalledTimes(2);
    expect(events).toEqual(["saved b"]);
    expect(saver.state).toBe("saved");
  });

  it.each([400, 413, 422])("drops only the batch refused with a %i, and goes on", async (status) => {
    const { saver, events, sent } = start(new ApiError(status, "refused", ""));

    saver.add({ id: "a" });
    saver.add({ id: "b" });
    await settle(60_000);

    expect(events).toEqual([`refused ${status} a`, "saved b"]);
    expect(sent.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(saver.state).toBe("saved");
  });

  it.each([404, 409, 415])("drops the whole queue on a %i, which is not about the batch", async (status) => {
    const { saver, events, sent } = start(new ApiError(status, "refused", ""));

    saver.add({ id: "a" });
    saver.add({ id: "b" });
    await settle(60_000);

    expect(events).toEqual([`refused ${status} a,b`]);
    expect(sent).toHaveLength(1);
    expect(saver.state).toBe("saved");
  });

  it("keeps a batch that expected a revision when the server says it is stale", async () => {
    const { saver, events } = start(new ApiError(409, "stale", ""));

    saver.add({ id: "a", expected: true });
    await settle();

    expect(events).toEqual(["outdated a", "saved a"]);
  });

  it("warns before leaving while a batch is on its way and while others wait behind it", async () => {
    const { saver } = start("never");
    saver.add({ id: "a" });
    await settle();
    expect(leave()).toBe(true);

    saver.add({ id: "b" });
    await settle();

    expect(leave()).toBe(true);
  });

  it("warns before leaving only while something is unsaved", async () => {
    const { saver } = start(network());
    expect(leave()).toBe(false);

    saver.add({ id: "a" });
    expect(leave()).toBe(true);
    await settle(1000);

    expect(leave()).toBe(false);
  });

  it("sends the queue with keepalive as the page is hidden, stopping where it no longer fits", async () => {
    const { saver, sent } = start("never");
    saver.add({ id: "a", text: "x".repeat(30_000) });
    saver.add({ id: "b", text: "é".repeat(10_000) });
    saver.add({ id: "c", text: "x".repeat(30_000) });
    saver.add({ id: "d" });
    await settle();

    window.dispatchEvent(new Event("pagehide"));

    const kept = sent.filter(({ keepalive }) => keepalive);
    expect(kept.map(({ id }) => id)).toEqual(["a", "b"]);
    expect(kept.reduce((total, { bytes }) => total + bytes, 0)).toBeLessThanOrEqual(64 * 1024);
  });

  it("sends nothing early behind a batch the server may refuse as stale", async () => {
    const { saver, sent } = start("never");
    saver.add({ id: "a" });
    saver.add({ id: "b", expected: true });
    saver.add({ id: "c" });
    await settle();

    window.dispatchEvent(new Event("pagehide"));

    expect(sent.filter(({ keepalive }) => keepalive).map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("sends nothing more once disposed", async () => {
    const { saver, sent } = start(network());
    saver.add({ id: "a" });
    await settle();

    saver.dispose();
    window.dispatchEvent(new Event("pagehide"));
    await settle(60_000);

    expect(sent).toHaveLength(1);
    expect(leave()).toBe(false);
  });
});
