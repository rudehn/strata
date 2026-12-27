import { arrange } from "@strata/layout";
import type { LayoutInput } from "@strata/layout";
import { id } from "@strata/core/testFixtures";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createLayoutClient } from "./layoutClient.ts";
import type { Answer, Message } from "./layoutWorker.ts";

/** A worker that keeps what it is told, and answers when the test says. */
class FakeWorker {
  told: Message[] = [];
  ended = false;
  onmessage: ((event: { data: Answer }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(message: Message) {
    this.told.push(message);
  }
  terminate() {
    this.ended = true;
  }
  /** The ids of the runs it was told of. */
  get runs(): number[] {
    return this.told.flatMap((message) => ("id" in message ? [message.id] : []));
  }
  answer(answer: Answer) {
    this.onmessage?.({ data: answer });
  }
  /** Says that it has loaded. */
  load() {
    this.answer({ ready: true });
  }
  fail() {
    this.onerror?.();
  }
}

let workers: FakeWorker[];
const start = () => {
  const worker = new FakeWorker();
  workers.push(worker);
  return worker as unknown as Worker;
};
beforeEach(() => {
  workers = [];
});
afterEach(() => {
  vi.useRealTimers();
});

const card = (n: number) => ({ id: id(n), type: "service", name: `Node ${n}`, width: 184, height: 64 });
/** Two cards and a line between them, which Suggested needs the engine for. */
const input: LayoutInput = {
  cards: [card(1), card(2)],
  lines: [{ id: id(3), sourceId: id(1), targetId: id(2) }],
  outside: [],
  corner: { x: 0, y: 0 },
};
const placesAt = (x: number) => new Map([[id(1), { x, y: 0 }]]);

/** A client whose worker has loaded, and is at a Suggested run. */
function busy() {
  const client = createLayoutClient(start);
  const first = client.run(input, "suggested");
  workers[0]!.load();
  return { client, first };
}

/** The worker at this place among those started, and the id of the last run it was told of. */
const lastRunOf = (at = 0) => ({ worker: workers[at]!, id: workers[at]!.runs.at(-1)! });

describe("without the engine", () => {
  test("Grid and Radial are worked out on the page, with no worker started", async () => {
    const client = createLayoutClient(start);
    for (const kind of ["grid", "radial"] as const) {
      await expect(client.run(input, kind)).resolves.toEqual(await arrange(input, kind, null));
    }
    expect(workers).toEqual([]);
  });

  test("of two quick runs on the page, only the second gets places", async () => {
    const client = createLayoutClient(start);
    const first = client.run(input, "grid");
    const second = client.run(input, "radial");
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(await arrange(input, "radial", null));
  });
});

describe("with the engine", () => {
  test("the worker is sent the run, and is kept for the next one", async () => {
    const client = createLayoutClient(start);
    const first = client.run(input, "suggested");
    const { worker } = lastRunOf();
    expect(worker.told).toEqual([{ id: lastRunOf().id, input, kind: "suggested" }]);
    worker.answer({ id: lastRunOf().id, places: placesAt(8) });
    await expect(first).resolves.toEqual(placesAt(8));

    const second = client.run(input, "force");
    worker.answer({ id: lastRunOf().id, places: placesAt(16) });
    await expect(second).resolves.toEqual(placesAt(16));
    expect(workers).toHaveLength(1);
  });

  test("of two quick runs, the first gives null and the second its places", async () => {
    const client = createLayoutClient(start);
    const first = client.run(input, "suggested");
    const second = client.run(input, "right");
    await expect(first).resolves.toBeNull();

    const worker = workers[0]!;
    worker.answer({ id: worker.runs[0]!, places: placesAt(8) });
    worker.answer({ id: worker.runs[1]!, places: placesAt(16) });
    await expect(second).resolves.toEqual(placesAt(16));
  });

  test("a worker that cannot be loaded rejects the run, and the next one starts another", async () => {
    const client = createLayoutClient(start);
    const first = client.run(input, "suggested");
    workers[0]!.fail();
    await expect(first).rejects.toThrow("The layout engine could not be loaded, or stopped");
    expect(workers[0]!.ended).toBe(true);

    const second = client.run(input, "suggested");
    expect(workers).toHaveLength(2);
    workers[1]!.answer({ id: lastRunOf(1).id, places: placesAt(8) });
    await expect(second).resolves.toEqual(placesAt(8));
  });

  test("a run that throws in the worker rejects, and the worker is kept", async () => {
    const client = createLayoutClient(start);
    const first = client.run(input, "suggested");
    workers[0]!.answer({ id: lastRunOf().id, error: "Error: no room" });
    await expect(first).rejects.toThrow("Error: no room");

    void client.run(input, "suggested");
    expect(workers).toHaveLength(1);
    expect(workers[0]!.ended).toBe(false);
  });

  test("a worker that cannot be started rejects the run, and the next one tries again", async () => {
    const refused = vi.fn<() => Worker>(() => {
      throw new Error("Not allowed");
    });
    const client = createLayoutClient(refused);
    await expect(client.run(input, "suggested")).rejects.toThrow("Not allowed");
    await expect(client.run(input, "suggested")).rejects.toThrow("Not allowed");
    expect(refused).toHaveBeenCalledTimes(2);
  });

  test("stop gives null, tells the worker, and an answer after it is ignored", async () => {
    const client = createLayoutClient(start);
    const run = client.run(input, "suggested");
    const { worker, id: ran } = lastRunOf();
    client.stop();
    expect(worker.told.at(-1)).toEqual({ stop: true });
    worker.answer({ id: ran, places: placesAt(8) });
    await expect(run).resolves.toBeNull();
  });

  test("a failing worker does not reject a run that is worked out on the page", async () => {
    const client = createLayoutClient(start);
    void client.run(input, "suggested");
    const run = client.run(input, "grid");
    workers[0]!.fail();
    await expect(run).resolves.toEqual(await arrange(input, "grid", null));
  });
});

describe("the failures of the engine in a row", () => {
  test("are counted over every way it fails, and a run that it answers ends the row", async () => {
    const client = createLayoutClient(start);
    expect(client.failures).toBe(0);
    const first = client.run(input, "suggested");
    workers[0]!.fail();
    await expect(first).rejects.toThrow();
    expect(client.failures).toBe(1);

    const second = client.run(input, "suggested");
    workers[1]!.answer({ id: lastRunOf(1).id, error: "Error: no room" });
    await expect(second).rejects.toThrow();
    expect(client.failures).toBe(2);

    const third = client.run(input, "suggested");
    workers[1]!.answer({ id: lastRunOf(1).id, places: placesAt(8) });
    await third;
    expect(client.failures).toBe(0);
  });

  test("are not ended by a layout that needs no engine", async () => {
    const client = createLayoutClient(start);
    const first = client.run(input, "suggested");
    workers[0]!.fail();
    await expect(first).rejects.toThrow();

    await client.run(input, "grid");

    expect(client.failures).toBe(1);
  });
});

describe("a worker too busy to hear that its run is no longer wanted", () => {
  beforeEach(() => vi.useFakeTimers());

  test("is ended after 300 ms, and the wanted run goes to a new one", async () => {
    const { client } = busy();
    const second = client.run(input, "force");
    vi.advanceTimersByTime(299);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.ended).toBe(false);

    vi.advanceTimersByTime(1);
    expect(workers[0]!.ended).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.told).toEqual([{ id: workers[0]!.runs[1], input, kind: "force" }]);
    workers[1]!.answer({ id: lastRunOf(1).id, places: placesAt(8) });
    await expect(second).resolves.toEqual(placesAt(8));
  });

  test("is kept if it answers the stale run in time", () => {
    const { client } = busy();
    void client.run(input, "force");
    vi.advanceTimersByTime(299);
    workers[0]!.answer({ id: workers[0]!.runs[0]!, places: null });
    vi.advanceTimersByTime(10_000);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.ended).toBe(false);
  });

  test("is not given longer by each further run", () => {
    const { client } = busy();
    for (let pressed = 0; pressed < 3; pressed += 1) {
      void client.run(input, "force");
      vi.advanceTimersByTime(100);
    }
    expect(workers[0]!.ended).toBe(true);
    expect(workers[1]!.runs).toEqual([workers[0]!.runs.at(-1)]);
  });

  test("has 300 ms from when its run was no longer wanted, whatever was so before it", () => {
    const { client } = busy();
    // The first run is stale from the start, the second from 250 ms, and the first is answered at 260 ms.
    void client.run(input, "force");
    vi.advanceTimersByTime(250);
    void client.run(input, "right");
    vi.advanceTimersByTime(10);
    workers[0]!.answer({ id: workers[0]!.runs[0]!, places: null });
    vi.advanceTimersByTime(289);
    expect(workers[0]!.ended).toBe(false);

    vi.advanceTimersByTime(1);
    expect(workers[0]!.ended).toBe(true);
    expect(workers[1]!.runs).toEqual([workers[0]!.runs.at(-1)]);
  });

  test("is not ended for the run that is wanted, however long it takes", () => {
    busy();
    vi.advanceTimersByTime(60_000);
    expect(workers[0]!.ended).toBe(false);
  });

  test.each([
    ["stop", (client: ReturnType<typeof createLayoutClient>) => client.stop()],
    ["a run on the page", (client: ReturnType<typeof createLayoutClient>) => void client.run(input, "grid")],
  ])("is ended after %s too, and no other is started until one is asked for", (_, leave) => {
    const { client } = busy();
    leave(client);
    expect(workers[0]!.told.at(-1)).toEqual({ stop: true });
    vi.advanceTimersByTime(300);
    expect(workers[0]!.ended).toBe(true);
    expect(workers).toHaveLength(1);

    void client.run(input, "suggested");
    expect(workers).toHaveLength(2);
  });

  test("is no longer heard once ended", async () => {
    const { client } = busy();
    const second = client.run(input, "force");
    vi.advanceTimersByTime(300);
    workers[0]!.fail();
    workers[0]!.answer({ id: workers[0]!.runs[1]!, places: placesAt(8) });
    workers[1]!.answer({ id: lastRunOf(1).id, places: placesAt(16) });
    await expect(second).resolves.toEqual(placesAt(16));
  });

  test("rejects the wanted run if the new one cannot be started", async () => {
    let started = 0;
    const client = createLayoutClient(() => {
      if (started++ > 0) throw new Error("Not allowed");
      return start();
    });
    void client.run(input, "suggested");
    workers[0]!.load();
    const second = expect(client.run(input, "force")).rejects.toThrow("Not allowed");
    vi.advanceTimersByTime(300);
    await second;
  });
});

describe("a worker that is still loading", () => {
  beforeEach(() => vi.useFakeTimers());

  test("is never ended for being slow, and the wanted run waits for it", async () => {
    const client = createLayoutClient(start);
    void client.run(input, "suggested");
    const second = client.run(input, "force");
    vi.advanceTimersByTime(60_000);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.ended).toBe(false);

    workers[0]!.load();
    workers[0]!.answer({ id: workers[0]!.runs[0]!, places: null });
    workers[0]!.answer({ id: workers[0]!.runs[1]!, places: placesAt(8) });
    await expect(second).resolves.toEqual(placesAt(8));
  });

  test("has its 300 ms from when it has loaded", () => {
    const client = createLayoutClient(start);
    void client.run(input, "suggested");
    void client.run(input, "force");
    vi.advanceTimersByTime(10_000);
    workers[0]!.load();
    vi.advanceTimersByTime(299);
    expect(workers[0]!.ended).toBe(false);
    vi.advanceTimersByTime(1);
    expect(workers[0]!.ended).toBe(true);
  });

  test("is so again when it took the place of one that was ended", () => {
    const { client } = busy();
    void client.run(input, "force");
    vi.advanceTimersByTime(300);
    void client.run(input, "right");
    vi.advanceTimersByTime(60_000);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.ended).toBe(false);
  });

  test("is not ended after stop either", () => {
    const client = createLayoutClient(start);
    void client.run(input, "suggested");
    client.stop();
    vi.advanceTimersByTime(60_000);
    expect(workers[0]!.ended).toBe(false);
  });
});
