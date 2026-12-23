import { applyBatch, LIMITS } from "@strata/core";
import type { GraphEdge, GraphNode, Operation } from "@strata/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { randomId } from "../lib/randomId.ts";
import { MODEL, modelServer } from "./fakeModelServer.ts";
import { createEditorStore, findEditor, openEditor } from "./store.ts";
import type { EditorStore } from "./store.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const node = (n: number, fields: Partial<GraphNode> = {}): GraphNode => ({
  id: id(n),
  parentId: null,
  type: "service",
  name: `Node ${n}`,
  description: "",
  properties: {},
  x: n * 10,
  y: n * 20,
  width: 184,
  height: 64,
  ...fields,
});
const edge = (n: number, source: number, target: number): GraphEdge => ({
  id: id(n),
  sourceId: id(source),
  targetId: id(target),
  type: "",
  name: "",
  properties: {},
});
const addNode = (n: number, fields?: Partial<GraphNode>): Operation => ({ op: "addNode", node: node(n, fields) });
const addEdge = (n: number, source: number, target: number): Operation => ({
  op: "addEdge",
  edge: edge(n, source, target),
});
const rename = (n: number, name: string): Operation => ({ op: "updateNode", id: id(n), set: { name } });

const describeAs = (n: number, description: string): Operation => ({
  op: "updateNode",
  id: id(n),
  set: { description },
});

const stores: EditorStore[] = [];
let server: ReturnType<typeof modelServer>;

/** A tab with the model open. */
function open() {
  const tab = server.client();
  const notices: string[] = [];
  const store = createEditorStore(server.document(), tab.api, (message) => notices.push(message));
  stores.push(store);
  return {
    tab,
    notices,
    store,
    get state() {
      return store.getState();
    },
    name: (n: number) => store.getState().graph.nodes.get(id(n))?.name,
  };
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** Puts something in the model before any tab opens it. */
const seed = (...operations: Operation[]) =>
  server.change({ batchId: randomId(), sessionId: id(999), summary: "Seed", operations });

beforeEach(() => {
  vi.useFakeTimers();
  server = modelServer();
});

afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.useRealTimers();
});

describe("editing", () => {
  it("shows an edit at once and saves it", async () => {
    const a = open();

    expect(a.state.edit("Add API", [addNode(1)])).toBeNull();

    expect(a.name(1)).toBe("Node 1");
    expect(a.state.saveState).toBe("saving");
    await settle();
    expect(a.state.saveState).toBe("saved");
    expect(a.state.revision).toBe(1);
    expect(server.graph.nodes.has(id(1))).toBe(true);
  });

  it("returns what core refuses and sends nothing", async () => {
    const a = open();

    expect(a.state.edit("Rename", [rename(1, "x")])).toMatchObject({ code: "not-found", index: 0 });
    const tooLong = a.state.edit("Add", [addNode(1, { name: "x".repeat(LIMITS.name + 1) })]);

    expect(tooLong).toMatchObject({ code: "invalid", index: 0 });
    await settle();
    expect(a.tab.sent).toEqual([]);
    expect(a.state.graph.nodes.size).toBe(0);
  });

  it.each<[string, Operation[], string]>([
    ["a thing that is not there", [rename(2, "x")], "Something this was about has been deleted."],
    [
      "one property too many",
      [{
        op: "updateNode",
        id: id(1),
        properties: Object.fromEntries(
          Array.from({ length: LIMITS.properties + 1 }, (_, i) => [`p${i}`, { kind: "text" as const, value: "" }]),
        ),
      }],
      `A thing can hold ${LIMITS.properties} properties.`,
    ],
    ["something that is there already", [addNode(1)], "This has been changed elsewhere."],
  ])("says plainly why it refuses %s", (_, operations, message) => {
    seed(addNode(1));
    const a = open();

    expect(a.state.edit("Change", operations)?.message).toBe(message);
  });

  it("keeps an edit that changes nothing out of the queue and the history", () => {
    seed(addNode(1));
    const a = open();

    expect(a.state.edit("Rename", [rename(1, "Node 1")])).toBeNull();

    expect(a.state.saveState).toBe("saved");
    expect(a.state.canUndo).toBe(false);
  });

  it("cuts a long summary to what the server takes", async () => {
    const a = open();
    a.state.edit(`Rename ${"😀".repeat(200)}`, [addNode(1)]);
    await settle();

    const [{ request }] = a.tab.sent as [(typeof a.tab.sent)[number]];
    expect(request.summary.length).toBeLessThanOrEqual(200);
    expect(request.summary.isWellFormed()).toBe(true);
  });

  it("keeps the identity of what an edit and a refresh leave alone", async () => {
    seed(addNode(1), addNode(2), addEdge(3, 1, 2));
    const a = open();
    const before = a.state.graph;

    a.state.edit("Rename", [rename(1, "API")]);
    expect(a.state.graph.nodes.get(id(2))).toBe(before.nodes.get(id(2)));
    expect(a.state.graph.edges).toBe(before.edges);
    await settle();

    const saved = a.state.graph;
    await a.state.refresh();
    await settle();
    expect(a.state.graph).toBe(saved);
    server.change({ batchId: randomId(), sessionId: id(999), summary: "Other", operations: [rename(2, "DB")] });
    const reading = a.state.refresh();
    await settle();
    await reading;
    expect(a.name(2)).toBe("DB");
    expect(a.state.graph.nodes.get(id(1))).toBe(saved.nodes.get(id(1)));
    expect(a.state.graph.edges.get(id(3))).toBe(saved.edges.get(id(3)));
  });

  it("drops removed things from the selection", () => {
    seed(addNode(1), addNode(2), addEdge(3, 1, 2));
    const a = open();
    a.state.select({ nodes: new Set([id(1), id(2)]), edges: new Set([id(3)]) });

    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);

    expect([...a.state.selection.nodes]).toEqual([id(2)]);
    expect([...a.state.selection.edges]).toEqual([]);
    const kept = a.state.selection;
    a.state.edit("Rename", [rename(2, "DB")]);
    expect(a.state.selection).toBe(kept);
  });
});

describe("the latest change", () => {
  it("is named by a token that lasts through saving and gives way to each later change", async () => {
    seed(addNode(1));
    const a = open();
    expect(a.state.latest).toBeUndefined();

    a.state.edit("Rename", [rename(1, "API")]);
    const first = a.state.latest;
    await settle();
    expect(a.state.latest).toBe(first);

    a.state.edit("Rename", [rename(1, "Gateway")]);
    expect(a.state.latest).not.toBe(first);

    void a.state.undo();
    await settle();
    expect(a.state.latest).toBe(first);
  });
});

describe("saving", () => {
  it("retries a lost reply with the same batch id, and the edit exists once", async () => {
    const a = open();
    a.tab.loseReplies = 1;

    a.state.edit("Add API", [addNode(1)]);
    await settle();
    expect(a.state.saveState).toBe("offline");
    await settle(1000);

    expect(a.state.saveState).toBe("saved");
    expect(a.tab.sent.map(({ request }) => request.batchId)).toEqual(Array(2).fill(a.tab.sent[0]?.request.batchId));
    expect(server.log).toHaveLength(1);
    expect(server.graph.nodes.size).toBe(1);
    expect(a.state.graph.nodes.size).toBe(1);
  });

  it("sends three edits made offline in order once online", async () => {
    const a = open();
    const states: string[] = [];
    a.store.subscribe((state) => {
      if (states.at(-1) !== state.saveState) states.push(state.saveState);
    });
    a.tab.offline = true;

    for (const n of [1, 2, 3]) a.state.edit(`Add ${n}`, [addNode(n)]);
    await settle();
    a.tab.offline = false;
    window.dispatchEvent(new Event("online"));
    await settle();

    expect(states).toEqual(["saving", "offline", "saving", "saved"]);
    expect(server.log.map(({ summary }) => summary)).toEqual(["Add 1", "Add 2", "Add 3"]);
  });

  it("drops the queue on a 422, reloads and says what was lost", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.offline = true;
    a.state.edit("Rename API", [rename(1, "API")]);
    a.state.edit("Add database", [addNode(2)]);
    await settle();
    seed({ op: "removeNode", id: id(1) });
    a.tab.offline = false;

    await settle(1000);

    expect(a.notices).toHaveLength(1);
    expect(a.notices[0]).toContain("“Rename API”");
    expect(a.notices[0]).toContain("“Add database”");
    expect(a.state.graph.nodes.size).toBe(0);
    expect(a.state.saveState).toBe("saved");
    expect(a.state.canUndo).toBe(false);
  });

  it("says that a change is too large", async () => {
    const a = open();
    a.tab.refuse = new ApiError(413, "too-large", "Too large.");

    a.state.edit("Paste", [addNode(1)]);
    await settle();

    expect(a.notices[0]).toContain("too large");
    expect(a.notices[0]).toContain("“Paste”");
    expect(a.state.graph.nodes.size).toBe(0);
  });

  it("says that the model was deleted", async () => {
    const a = open();
    server.state.deleted = true;

    a.state.edit("Add API", [addNode(1)]);
    await settle();

    expect(a.notices).toEqual([expect.stringMatching(/deleted.*“Add API”/)]);
    expect(a.state.gone).toBe(true);
    expect(a.state.edit("Add", [addNode(2)])).not.toBeNull();
    server.state.deleted = false;
    void a.state.refresh();
    await settle();
    expect(a.state.gone).toBe(false);
  });

  it("finds out on a refresh that the model was deleted", async () => {
    const a = open();
    server.state.deleted = true;

    void a.state.refresh();
    await settle();

    expect(a.state.gone).toBe(true);
    expect(a.notices).toEqual([expect.stringMatching(/deleted/)]);
  });

  it("keeps queued edits through a refresh", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.delay = () => 100;
    a.state.edit("Rename", [rename(1, "API")]);
    a.state.edit("Add database", [addNode(2)]);
    await settle();
    a.tab.delay = () => 0;

    void a.state.refresh();
    await settle();

    expect(a.name(1)).toBe("API");
    expect(a.name(2)).toBe("Node 2");
    expect(a.state.saveState).toBe("saving");
    await settle(200);
    expect(server.graph.nodes.size).toBe(2);
  });

  it("leaves a queued edit that no longer applies off the screen until the server has answered", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.offline = true;
    a.state.edit("Rename", [rename(1, "API")]);
    await settle();
    seed({ op: "removeNode", id: id(1) });
    a.tab.offline = false;

    void a.state.refresh();
    await settle();

    expect(a.name(1)).toBeUndefined();
    expect(a.state.saveState).toBe("offline");
    expect(a.notices).toEqual([]);
    await settle(1000);
    expect(a.notices[0]).toContain("“Rename”");
  });

  it("does not apply twice a batch that a refresh already brought back", async () => {
    const a = open();
    a.tab.loseReplies = 1;
    a.state.edit("Add API", [addNode(1)]);
    await settle();
    seed(rename(1, "Theirs"));

    void a.state.refresh();
    await settle(1000);

    expect(a.name(1)).toBe("Theirs");
    expect(a.state.graph).toEqual(server.graph);
  });

  it("never shows its own change over a later one it has already read", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.loseReplies = 1;
    a.state.edit("Rename", [rename(1, "Mine")]);
    await settle();
    seed(rename(1, "Theirs"));
    void a.state.refresh();
    await settle();
    const names: (string | undefined)[] = [];
    a.store.subscribe(() => names.push(a.name(1)));

    await settle(1000);

    expect(new Set(names)).toEqual(new Set(["Theirs"]));
    expect(a.state.revision).toBe(3);
  });

  it("can still undo a batch that a refresh brought back before the reply did", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.loseReplies = 1;
    a.state.edit("Rename", [rename(1, "Mine")]);
    await settle();
    void a.state.refresh();
    await settle(1000);

    void a.state.undo();
    await settle();

    expect(server.graph.nodes.get(id(1))?.name).toBe("Node 1");
  });

  it("ignores a read that is older than what it has", async () => {
    const a = open();
    a.tab.delay = () => 100;
    void a.state.refresh();
    a.tab.delay = () => 0;
    a.state.edit("Add API", [addNode(1)]);

    await settle(100);

    expect(a.name(1)).toBe("Node 1");
    expect(a.state.revision).toBe(1);
  });

  it("refreshes after a reply that shows someone else edited", async () => {
    const a = open();
    seed(addNode(5));

    a.state.edit("Add API", [addNode(1)]);
    await settle();

    expect(a.state.graph).toEqual(server.graph);
    expect(a.state.revision).toBe(2);
  });

  it("keeps the edits to different fields from two tabs", async () => {
    seed(addNode(1));
    const a = open();
    const b = open();

    a.state.edit("Rename", [rename(1, "API")]);
    b.state.edit("Describe", [{ op: "updateNode", id: id(1), set: { description: "Serves requests." } }]);
    await settle();
    void a.state.refresh();
    void b.state.refresh();
    await settle();

    for (const tab of [a, b]) {
      expect(tab.state.graph.nodes.get(id(1))).toMatchObject({ name: "API", description: "Serves requests." });
    }
  });

  it("refreshes when the tab regains focus, while watched", async () => {
    const a = open();
    const stop = a.store.watch();
    seed(addNode(1));

    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(a.name(1)).toBe("Node 1");

    stop();
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(a.tab.reads).toBe(1);
  });
});

describe("answers and reads that go wrong", () => {
  it("keeps a saved edit on screen when it was confirmed while the screen was behind", async () => {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Add one", [addNode(1)]);
    a.state.edit("Add two", [addNode(2)]);
    await settle();
    // The page is hidden, and of the two requests only the second arrives.
    window.dispatchEvent(new Event("pagehide"));
    const second = a.tab.sent.find(({ request, keepalive }) => keepalive && request.summary === "Add two");
    server.change(second!.request);
    seed(addNode(5));
    a.tab.offline = false;
    a.tab.failReads = true;

    await settle(1000);

    expect(a.state.saveState).toBe("saved");
    expect(a.name(2)).toBe("Node 2");
    a.tab.failReads = false;
    await settle(15_000);
    expect(a.state.graph).toEqual(server.graph);
  });

  it("takes an older model from a server that has been put back, once nothing is unsaved", async () => {
    const backup = { graph: server.graph, revision: server.revision };
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    await settle();
    server.restore(backup);

    void a.state.refresh();
    await settle();

    expect(a.state.graph.nodes.size).toBe(0);
    expect(a.state.revision).toBe(0);
  });

  it("saves an undo made before the tab has read a server that has been put back", async () => {
    seed(addNode(1));
    const a = open();
    a.state.edit("Rename", [rename(1, "API")]);
    await settle();
    const backup = { graph: server.graph, revision: server.revision };
    seed(addNode(2));
    void a.state.refresh();
    await settle();
    server.restore(backup);

    const undone = a.state.undo();
    a.state.edit("Add", [addNode(3)]);
    await settle(30_000);

    expect(await undone).toEqual([]);
    expect(a.state.saveState).toBe("saved");
    expect(server.log.map(({ summary }) => summary).slice(-2)).toEqual(["Undo: Rename", "Add"]);
    expect(a.name(1)).toBe("Node 1");
    expect(a.state.graph).toEqual(server.graph);
  });

  it("shows an edit saved to a server that has been put back", async () => {
    seed(addNode(1));
    const backup = { graph: server.graph, revision: server.revision };
    seed(addNode(2));
    seed(addNode(3));
    const a = open();
    server.restore(backup);

    a.state.edit("Add four", [addNode(4)]);
    await settle();

    expect(a.state.graph).toEqual(server.graph);
    expect(a.state.revision).toBe(2);
  });

  it("brings back nothing it removed when a hidden page lives on and reads before the replies", async () => {
    seed(addNode(2));
    const a = open();
    a.tab.keepaliveInOrder = true;
    a.tab.delay = () => 500;
    a.state.edit("Add", [addNode(1)]);
    // Applied again to a model that has it already, this fails on the second node and so leaves the first in place.
    a.state.edit("Delete", [
      { op: "removeNode", id: id(1) },
      { op: "removeNode", id: id(2) },
    ]);
    // Time for the ordinary request to set off, and be slow.
    await settle(1);
    window.dispatchEvent(new Event("pagehide"));
    a.tab.delay = () => 0;

    void a.state.refresh();
    await settle();

    expect(a.name(1)).toBeUndefined();
    await settle(30_000);
    expect(a.state.graph).toEqual(server.graph);
    expect(a.state.saveState).toBe("saved");
  });

  it("tries the automatic refresh again until it works", async () => {
    const a = open();
    seed(addNode(5));
    a.tab.failReads = true;

    a.state.edit("Add API", [addNode(1)]);
    await settle(30_000);
    expect(a.name(5)).toBeUndefined();
    expect(a.tab.reads).toBeGreaterThan(3);
    a.tab.failReads = false;
    await settle(15_000);

    expect(a.name(5)).toBe("Node 5");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("changes neither of two names when someone else has renamed one unseen", async () => {
    seed(addNode(1), addNode(2));
    const a = open();
    a.state.edit("Rename both", [rename(1, "One"), rename(2, "Two")]);
    await settle();
    seed(rename(2, "Theirs"));

    const undone = a.state.undo();
    await settle();

    expect(await undone).toEqual([{ entity: "node", id: id(2), reason: "changed" }]);
    for (const graph of [server.graph, a.state.graph]) {
      expect([...graph.nodes.values()].map(({ name }) => name)).toEqual(["One", "Theirs"]);
    }
    expect(server.log.map(({ summary }) => summary)).not.toContain("Undo: Rename both");
  });

  it("sends no undo while anything is queued ahead of it, even at the revision it would expect", async () => {
    seed(addNode(1), addNode(2));
    const b = open();
    const c = open();
    b.tab.delay = () => 100;
    b.state.edit("Delete in B", [{ op: "removeNode", id: id(2) }]);
    const undone = b.state.undo();
    await settle(10);
    // C's delete gets there first, which raises the revision to what B's undo would expect.
    c.state.edit("Delete in C", [{ op: "removeNode", id: id(2) }]);
    await settle();

    window.dispatchEvent(new Event("pagehide"));
    await settle(30_000);

    expect(server.graph.nodes.has(id(2))).toBe(false);
    expect(server.log.map(({ summary }) => summary)).toEqual(["Seed", "Delete in C"]);
    expect(await undone).toEqual([]);
    expect(b.state.graph).toEqual(server.graph);
  });
});

describe("a disposed editor", () => {
  it("refuses edits, adds no listeners and ends the waiting undos", async () => {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Add", [addNode(1)]);
    const waiting = a.state.undo();
    const failed = expect(waiting).rejects.toThrow("closed");

    a.store.dispose();

    await failed;
    expect(a.state.edit("Add", [addNode(2)])).toMatchObject({ code: "closed" });
    await expect(a.state.undo()).rejects.toThrow("closed");
    await expect(a.state.redo()).rejects.toThrow("closed");
    const listen = vi.spyOn(window, "addEventListener");
    a.store.watch()();
    void a.state.refresh();
    expect(listen).not.toHaveBeenCalled();
    expect(a.tab.reads).toBe(0);
  });
});

describe("edits from one visit to a field", () => {
  it("are undone and redone in one step, however many saves they took", async () => {
    seed(addNode(1));
    const a = open();
    const visit = {};

    for (const description of ["The", "The public", "The public API"]) {
      expect(a.state.edit("Edit the description", [describeAs(1, description)], visit)).toBeNull();
      await settle();
    }

    expect(server.log).toHaveLength(4);
    expect(await a.state.undo()).toEqual([]);
    expect(server.graph.nodes.get(id(1))?.description).toBe("");
    expect(a.state.canUndo).toBe(false);
    expect(await a.state.redo()).toEqual([]);
    expect(server.graph.nodes.get(id(1))?.description).toBe("The public API");
  });

  it("are one step though none has been answered yet", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.offline = true;
    const visit = {};
    a.state.edit("Rename", [rename(1, "A")], visit);
    a.state.edit("Rename", [rename(1, "AB")], visit);

    void a.state.undo();
    expect(a.name(1)).toBe("Node 1");
    a.tab.offline = false;
    await settle(20_000);

    expect(server.graph.nodes.get(id(1))?.name).toBe("Node 1");
    expect(a.state.saveState).toBe("saved");
  });

  it("stay apart from those of another visit, and of another kind of change", async () => {
    seed(addNode(1));
    const a = open();
    a.state.edit("Rename", [rename(1, "A")], {});
    a.state.edit("Rename", [rename(1, "B")], {});
    a.state.edit("Rename", [rename(1, "C")]);
    await settle();

    await a.state.undo();
    expect(a.name(1)).toBe("B");
    await a.state.undo();
    expect(a.name(1)).toBe("A");
  });

  it("leave nothing to undo when the field ends as it began", async () => {
    seed(addNode(1));
    const a = open();
    const visit = {};
    a.state.edit("Rename", [rename(1, "A")], visit);
    a.state.edit("Rename", [rename(1, "Node 1")], visit);

    expect(a.state.canUndo).toBe(false);
    await settle();
    expect(a.state.canUndo).toBe(false);
    expect(a.name(1)).toBe("Node 1");
  });

  it("start a new step where another window wrote in between, though this one had not seen it", async () => {
    seed(addNode(1, { description: "old" }));
    const a = open();
    const visit = {};
    a.state.edit("Edit the description", [describeAs(1, "old!")], visit);
    await settle();
    seed(describeAs(1, "Z"));

    a.state.edit("Edit the description", [describeAs(1, "old")], visit);
    await settle();

    expect(a.state.canUndo).toBe(true);
    expect(await a.state.undo()).toEqual([]);
    expect(server.graph.nodes.get(id(1))?.description).toBe("Z");
  });

  it("keep what another window wrote however long the typing goes on", async () => {
    seed(addNode(1, { description: "old" }));
    const a = open();
    const visit = {};
    a.state.edit("Edit the description", [describeAs(1, "old!")], visit);
    await settle();
    seed(describeAs(1, "Z"));
    a.state.edit("Edit the description", [describeAs(1, "old")], visit);
    await settle();
    a.state.edit("Edit the description", [describeAs(1, "old!?")], visit);
    await settle();

    await a.state.undo();
    expect(server.graph.nodes.get(id(1))?.description).toBe("Z");
  });

  it("undo only back to what another window wrote, though asked before the server answered", async () => {
    seed(addNode(1, { description: "old" }));
    const a = open();
    const visit = {};
    a.state.edit("Edit the description", [describeAs(1, "old!")], visit);
    await settle();
    seed(describeAs(1, "Z"));
    a.state.edit("Edit the description", [describeAs(1, "mine")], visit);

    void a.state.undo();
    await settle(20_000);

    expect(server.graph.nodes.get(id(1))?.description).toBe("Z");
    expect(a.state.graph).toEqual(server.graph);
  });

  it("keep what the server took when it refuses a later one", async () => {
    seed(addNode(1));
    const a = open();
    const visit = {};
    a.state.edit("Rename", [rename(1, "A")], visit);
    await settle();
    a.tab.refuse = new ApiError(422, "not-found", "No.");
    a.state.edit("Rename", [rename(1, "AB")], visit);
    await settle();

    expect(a.name(1)).toBe("A");
    expect(await a.state.undo()).toEqual([]);
    expect(a.name(1)).toBe("Node 1");
  });
});

describe("undo and redo", () => {
  it("undoes and redoes a delete with its edges and position", async () => {
    seed(addNode(1), addNode(2), addEdge(3, 1, 2));
    const a = open();
    const original = a.state.graph;

    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    await settle();
    const undone = a.state.undo();
    expect(a.state.graph).toEqual(original);
    await settle();
    expect(await undone).toEqual([]);
    expect(server.graph).toEqual(original);
    expect(a.state.canUndo).toBe(false);

    const redone = a.state.redo();
    await settle();
    expect(await redone).toEqual([]);
    expect(server.graph.nodes.has(id(1))).toBe(false);
    expect(server.graph.edges.size).toBe(0);
    void a.state.undo();
    await settle();
    expect(server.graph).toEqual(original);
    expect(a.state.graph).toEqual(original);
  });

  it("removes nothing when someone has connected to what would be undone", async () => {
    seed(addNode(2));
    const a = open();
    a.state.edit("Add API", [addNode(1)]);
    await settle();
    const b = open();
    b.state.edit("Connect", [addEdge(3, 2, 1)]);
    await settle();

    const undone = a.state.undo();
    await settle();

    expect(await undone).toEqual([{ entity: "node", id: id(1), reason: "has-edges" }]);
    expect(server.graph.nodes.has(id(1))).toBe(true);
    expect(server.graph.edges.size).toBe(1);
    expect(a.state.graph).toEqual(server.graph);
    expect(a.state.saveState).toBe("saved");
    expect(a.state.canRedo).toBe(false);
  });

  it("plans again after a 409 and takes back only its own change", async () => {
    seed(addNode(1), addNode(2));
    const a = open();
    a.state.edit("Rename", [rename(1, "API")]);
    await settle();
    seed(rename(2, "Theirs"));

    const undone = a.state.undo();
    await settle();

    expect(await undone).toEqual([]);
    expect(server.graph.nodes.get(id(1))?.name).toBe("Node 1");
    expect(server.graph.nodes.get(id(2))?.name).toBe("Theirs");
    expect(a.state.graph).toEqual(server.graph);
  });

  it("does not undo over a change it has not seen yet", async () => {
    seed(addNode(1));
    const a = open();
    a.state.edit("Rename", [rename(1, "Mine")]);
    await settle();
    seed(rename(1, "Theirs"));

    const undone = a.state.undo();
    await settle();

    expect(await undone).toEqual([{ entity: "node", id: id(1), reason: "changed" }]);
    expect(a.name(1)).toBe("Theirs");
    expect(server.graph.nodes.get(id(1))?.name).toBe("Theirs");
  });

  it("checks for conflicts on screen before doing anything", async () => {
    seed(addNode(1));
    const a = open();
    a.state.edit("Rename", [rename(1, "Mine")]);
    await settle();
    seed(rename(1, "Theirs"));
    void a.state.refresh();
    await settle();

    expect(await a.state.undo()).toEqual([{ entity: "node", id: id(1), reason: "changed" }]);

    expect(a.tab.sent).toHaveLength(1);
    expect(a.state.canUndo).toBe(false);
  });

  it("shows offline undos and redos at once and sends them in order", async () => {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Add API", [addNode(1)]);
    a.state.edit("Rename", [rename(1, "API")]);

    const first = a.state.undo();
    expect(a.name(1)).toBe("Node 1");
    const second = a.state.undo();
    expect(a.name(1)).toBeUndefined();
    const third = a.state.redo();
    expect(a.name(1)).toBe("Node 1");
    let answered = false;
    void first.then(() => (answered = true));
    await settle(30_000);
    expect(answered).toBe(false);

    a.tab.offline = false;
    window.dispatchEvent(new Event("online"));
    await settle();

    expect(await Promise.all([first, second, third])).toEqual([[], [], []]);
    expect(server.log.map(({ summary }) => summary)).toEqual([
      "Add API",
      "Rename",
      "Undo: Rename",
      "Undo: Add API",
      "Redo: Add API",
    ]);
    expect(server.log.map(({ expectedRevision }) => expectedRevision)).toEqual([undefined, undefined, 2, 3, 4]);
    expect(a.state.graph).toEqual(server.graph);
  });

  it("retries an undo whose reply was lost without doing it twice", async () => {
    const a = open();
    a.state.edit("Add API", [addNode(1)]);
    await settle();
    a.tab.loseReplies = 1;
    const undone = a.state.undo();
    await settle();
    void a.state.refresh();

    await settle(1000);

    expect(await undone).toEqual([]);
    expect(server.log).toHaveLength(2);
    expect(a.state.graph.nodes.size).toBe(0);
    expect(a.state.canRedo).toBe(true);
  });

  it("keeps the history right after a refresh brings in another change", async () => {
    seed(addNode(1), addNode(2));
    const a = open();
    a.tab.offline = true;
    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    await settle();
    seed(rename(1, "Theirs"), addEdge(3, 1, 2));
    a.tab.offline = false;
    void a.state.refresh();
    await settle(1000);

    void a.state.undo();
    await settle();

    expect(server.graph.nodes.get(id(1))?.name).toBe("Theirs");
    expect(server.graph.edges.has(id(3))).toBe(true);
  });

  /** B connects a new edge to node 1 and renames it, which A does not see before acting. */
  function raced(other = 2) {
    seed(addNode(1), addNode(2));
    const a = open();
    const b = open();
    if (other !== 2) b.state.edit("Add", [addNode(other)]);
    b.state.edit("Connect and rename", [addEdge(9, other, 1), rename(1, "B's name")]);
    return { a, b };
  }

  const expectBothKept = (a: ReturnType<typeof open>) => {
    for (const graph of [server.graph, a.state.graph]) {
      expect(graph.nodes.get(id(1))?.name).toBe("B's name");
      expect(graph.edges.has(id(9))).toBe(true);
    }
  };

  it.each([
    ["between nodes A has", 2],
    ["to a node A has never seen", 5],
  ])("brings back what another tab had done to a deleted node, with an edge %s", async (_what, other) => {
    const { a } = raced(other);
    await settle();
    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    await settle();

    const undone = a.state.undo();
    await settle();

    expect(await undone).toEqual([]);
    expectBothKept(a);
  });

  it.each([
    ["while the delete is on its way", false],
    ["while offline", true],
  ])("brings it back when the delete is undone %s", async (_what, offline) => {
    const { a } = raced(5);
    await settle();
    a.tab.offline = offline;
    a.tab.delay = () => 100;
    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    const undone = a.state.undo();
    await settle(50);
    a.tab.offline = false;

    await settle(30_000);

    expect(await undone).toEqual([]);
    expectBothKept(a);
  });

  it("brings it back when the delete's reply was lost and a refresh came first", async () => {
    const { a } = raced(5);
    await settle();
    a.tab.loseReplies = 1;
    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    await settle();
    void a.state.refresh();
    await settle();
    const undone = a.state.undo();

    await settle(1000);

    expect(await undone).toEqual([]);
    expectBothKept(a);
  });

  it("brings back the name it overwrote without having seen it", async () => {
    const { a } = raced();
    await settle();
    a.state.edit("Rename", [rename(1, "A's name")]);
    await settle();

    void a.state.undo();
    await settle();

    expectBothKept(a);
  });

  it("sends no undo ahead of its turn once what it was planned from may be out of date", async () => {
    const { a } = raced();
    await settle();
    a.tab.delay = () => 100;
    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    await settle(10);
    a.tab.delay = () => 0;
    void a.state.refresh();
    await settle(10);
    void a.state.undo();

    window.dispatchEvent(new Event("pagehide"));

    expect(a.tab.sent.filter(({ keepalive }) => keepalive).map(({ request }) => request.summary)).toEqual(["Delete"]);
    await settle(1000);
    expectBothKept(a);
  });

  it("still undoes when a later batch was sent early on an older revision", async () => {
    const { a } = raced();
    await settle();
    a.tab.delay = () => 100;
    a.state.edit("Delete", [{ op: "removeNode", id: id(1) }]);
    const undone = a.state.undo();
    a.state.edit("Add", [addNode(7)]);
    await settle(10);
    window.dispatchEvent(new Event("pagehide"));
    a.tab.delay = () => 0;

    await settle(30_000);

    expect(await undone).toEqual([]);
    expectBothKept(a);
  });

  it("puts the history back when a refused queue held an undo", async () => {
    const a = open();
    a.state.edit("Add API", [addNode(1)]);
    await settle();
    a.tab.refuse = new ApiError(400, "malformed", "No.");

    const undone = a.state.undo();
    await settle();

    expect(await undone).toEqual([]);
    expect(a.notices[0]).toContain("“Undo: Add API”");
    expect(a.state.canUndo).toBe(true);
    expect(a.state.canRedo).toBe(false);
    void a.state.undo();
    await settle();
    expect(server.graph.nodes.size).toBe(0);
  });

  it("remembers 100 edits, and a new edit clears redo", async () => {
    const a = open();
    for (let n = 1; n <= 101; n += 1) a.state.edit(`Add ${n}`, [addNode(n)]);
    for (let n = 0; n < 101; n += 1) void a.state.undo();
    await settle();
    expect([...server.graph.nodes.keys()]).toEqual([id(1)]);

    a.state.edit("Add more", [addNode(200)]);

    expect(a.state.canRedo).toBe(false);
    expect(await a.state.redo()).toEqual([]);
  });
});

describe("open editors", () => {
  it("lets go of all but the last few that are saved and not shown", () => {
    const tab = server.client();
    const model = (n: number) => ({ ...server.document(), id: id(n) });
    const opened = (n: number) => openEditor(model(n), tab.api, () => {});
    tab.offline = true;
    const unsaved = opened(1);
    unsaved.getState().edit("Add", [addNode(1)]);
    const shown = opened(2);
    const stop = shown.watch();

    const rest = [3, 4, 5, 6, 7].map(opened);
    stores.push(unsaved, shown, ...rest);

    expect([1, 2, 3, 4, 5, 6, 7].filter((n) => findEditor(id(n)))).toEqual([1, 2, 5, 6, 7]);
    expect(rest[0]!.getState().edit("Add", [addNode(1)])).toMatchObject({ code: "closed" });
    stop();
    expect([1, 2, 3, 4, 5, 6, 7].filter((n) => findEditor(id(n)))).toEqual([1, 2, 6, 7]);
  });

  it("gives one store for a model, however often it is opened", () => {
    const tab = server.client();
    const first = openEditor(server.document(), tab.api, () => {});
    stores.push(first);

    first.getState().edit("Add", [addNode(1)]);

    expect(openEditor(server.document(), tab.api, () => {})).toBe(first);
    expect(findEditor(MODEL)).toBe(first);
    first.dispose();
    expect(findEditor(MODEL)).toBeUndefined();
  });

  it("goes on saving after the page is left", async () => {
    const a = open();
    const stop = a.store.watch();
    a.tab.offline = true;
    a.state.edit("Add", [addNode(1)]);
    stop();
    await settle();
    a.tab.offline = false;

    await settle(1000);

    expect(server.graph.nodes.size).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops its timers when disposed", async () => {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Add", [addNode(1)]);
    await settle();

    a.store.dispose();

    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("online"));
    await settle(60_000);
    expect(a.tab.sent).toHaveLength(1);
  });

  it("applies every batch on top of the server's graph", () => {
    // A guard for the tests above: the fake server really runs core.
    expect(applyBatch(server.graph, [rename(1, "x")]).ok).toBe(false);
  });
});

describe("more than the server takes at once", () => {
  const TOO_LARGE_TO_DELETE = "That is too much to delete at once, because it could not be undone. Delete it in parts.";
  const inside = (from: number, count: number) =>
    Array.from({ length: count }, (_, n) => addNode(from + n, { parentId: id(1) }));
  /** Puts in node 1 more than one batch can bring back. */
  const fill = () => {
    seed(...inside(100, LIMITS.batch / 2));
    seed(...inside(100_000, LIMITS.batch / 2 + 1));
  };
  const remove: Operation = { op: "removeNode", id: id(1) };

  it("refuses a deletion that could not be undone, and keeps what else is unsaved", async () => {
    seed(addNode(1), addNode(2));
    fill();
    const a = open();
    a.state.edit("Rename", [rename(2, "Kept")]);

    expect(a.state.edit("Delete", [remove])).toMatchObject({ code: "invalid", message: TOO_LARGE_TO_DELETE });

    await settle();
    expect(a.name(2)).toBe("Kept");
    expect(server.graph.nodes.get(id(2))?.name).toBe("Kept");
    expect(server.graph.nodes.has(id(1))).toBe(true);
    expect(a.state.undoLabel).toBe("Rename");
  }, 60_000);

  // Deleted here as one node; on the server others had filled it, which is only learnt from its answer.
  for (const when of ["once saved", "while it waits to be"]) {
    it(`gives up an undo that has grown too large ${when}, and keeps what else is unsaved`, async () => {
      seed(addNode(1), addNode(2));
      const a = open();
      fill();
      a.state.edit("Delete", [remove]);
      let undone: Promise<unknown> | undefined;
      if (when === "once saved") {
        await settle();
        undone = a.state.undo();
      } else {
        undone = a.state.undo();
      }
      a.state.edit("Rename", [rename(2, "Kept")]);
      await settle(1000);

      expect(await undone).toEqual([]);
      expect(a.notices).toEqual(["That is too much to undo at once. Nothing was changed."]);
      expect(server.graph.nodes.get(id(2))?.name).toBe("Kept");
      expect(server.graph.nodes.has(id(1))).toBe(false);
      expect(a.state.saveState).toBe("saved");
    }, 60_000);
  }
});
