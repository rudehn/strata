// What is kept, and what is said, when the server refuses an edit.
import type { Operation } from "@strata/core";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client.ts";
import { addEdge, addNode, describeAs, id, open, rename, seed, server, settle } from "./storeTesting.ts";

const remove = (n: number): Operation => ({ op: "removeNode", id: id(n) });
const tooLarge = () => new ApiError(413, "too-large", "Too large.");

type Tab = ReturnType<typeof open>;

const logged = () => server.log.map(({ summary }) => summary);

function expectSame(tab: Tab) {
  expect(tab.state.saveState).toBe("saved");
  expect(tab.state.graph).toEqual(server.graph);
}

/** The edits wait offline, then are all sent. */
async function reconnect(tab: Tab) {
  tab.tab.offline = false;
  window.dispatchEvent(new Event("online"));
  await settle(60_000);
}

describe("one edit the server refuses", () => {
  it("is the only one lost when another tab has deleted what it was about", async () => {
    seed(addNode(1), addNode(2));
    const a = open();
    a.tab.offline = true;
    a.state.edit("Rename one", [rename(1, "One")]);
    a.state.edit("Rename two", [rename(2, "Two")]);
    a.state.edit("Add three", [addNode(3)]);
    await settle();
    seed(remove(1));

    await reconnect(a);

    expect(logged().slice(-2)).toEqual(["Rename two", "Add three"]);
    expect(a.notices).toEqual([
      "Something a change was about has been deleted. This change was not saved: “Rename one”.",
    ]);
    expect(a.state.undoLabel).toBe("Add three");
    expectSame(a);
  });

  it("takes only what needs it, after an undo that could not be done", async () => {
    // 1 holds 2; 3 is beside them.
    seed(addNode(1), addNode(2, { parentId: id(1) }), addNode(3));
    const a = open();
    a.state.edit("Delete two", [remove(2)]);
    await settle();
    a.tab.offline = true;
    await settle();
    seed(remove(1));
    const undone = a.state.undo();
    a.state.edit("Rename two", [rename(2, "Two")]);
    a.state.edit("Rename other", [rename(3, "Three")]);
    a.state.edit("Add four", [addNode(4)]);

    await reconnect(a);

    expect(await undone).not.toEqual([]);
    expect(logged().slice(-2)).toEqual(["Rename other", "Add four"]);
    expect(a.notices).toEqual([
      "Something a change was about has been deleted. This change was not saved: “Rename two”.",
    ]);
    expect(a.state.canRedo).toBe(false);
    expectSame(a);
    // Only what was saved can be taken back.
    await a.state.undo();
    await a.state.undo();
    await settle();
    expect(a.state.canUndo).toBe(false);
    expectSame(a);
  });

  it("takes those that cannot be applied without it, and gives its reason once", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.condemn = tooLarge();
    a.state.edit("Add two", [addNode(2)]);
    a.state.edit("Rename two", [rename(2, "Two")]);
    a.state.edit("Rename one", [rename(1, "One")]);
    a.state.edit("Add inside two", [addNode(3, { parentId: id(2) })]);

    await settle();

    expect(logged().slice(1)).toEqual(["Rename one"]);
    expect(a.notices).toEqual([
      "A change was too large to save. These changes were not saved: “Add two”, “Rename two”, “Add inside two”.",
    ]);
    expectSame(a);
  });

  it("gives each reason there is, in one message", async () => {
    seed(addNode(1), addNode(2));
    const a = open();
    a.tab.condemn = tooLarge();
    a.tab.offline = true;
    a.state.edit("Add three", [addNode(3)]);
    a.state.edit("Rename one", [rename(1, "One")]);
    await settle();
    seed(remove(1));

    await reconnect(a);

    expect(a.notices).toEqual([
      "A change was too large to save. Something a change was about has been deleted. " +
        "These changes were not saved: “Add three”, “Rename one”.",
    ]);
    expectSame(a);
  });

  it.each([
    [400, "malformed", "The server could not read a change."],
    [413, "unexpected", "A change was too large to save."],
    [422, "duplicate-id", "Something a change was to add is there already."],
    [422, "parent-loop", "A change would have put something inside itself."],
    [422, "too-many-properties", "A change would have given something more than 100 properties."],
  ])("leaves the others on a %i %s, and says why", async (status, code, why) => {
    const a = open();
    a.tab.condemn = new ApiError(status, code, "No.");
    a.state.edit("Add one", [addNode(1)]);
    a.state.edit("Add two", [addNode(2)]);
    await settle();

    expect(a.notices).toEqual([`${why} This change was not saved: “Add one”.`]);
    expect([...server.graph.nodes.keys()]).toEqual([id(2)]);
    expectSame(a);
  });

  it.each([
    [404, "not-found", /^This model had been deleted\./],
    [415, "unsupported-media-type", /^The server refused a change\./],
  ])("is not alone on a %i, which is about more than the edit", async (status, code, why) => {
    const a = open();
    a.tab.refuse = new ApiError(status, code, "No.");
    a.state.edit("Add one", [addNode(1)]);
    a.state.edit("Add two", [addNode(2)]);
    await settle();

    expect(a.notices).toEqual([expect.stringMatching(why)]);
    expect(a.notices[0]).toContain("“Add one”, “Add two”");
    expect(server.graph.nodes.size).toBe(0);
    expect(a.state.graph.nodes.size).toBe(0);
  });

  it("is told of at once if the rest has to wait", async () => {
    const a = open();
    a.tab.condemn = tooLarge();
    a.state.edit("Add one", [addNode(1)]);
    a.tab.delay = () => 100;
    a.state.edit("Add two", [addNode(2)]);
    await settle(150);
    a.tab.offline = true;
    await settle(100);

    expect(a.state.saveState).toBe("offline");
    expect(a.notices).toHaveLength(1);
    await reconnect(a);
    expect(a.notices).toHaveLength(1);
    expectSame(a);
  });

  it("still gives the true reason for one that follows after the message", async () => {
    const a = open();
    a.tab.condemn = tooLarge();
    a.state.edit("Add one", [addNode(1)]);
    a.tab.delay = () => 100;
    a.state.edit("Rename one", [rename(1, "One")]);
    await settle(150);
    a.tab.offline = true;
    await settle(100);
    await reconnect(a);

    expect(a.notices).toEqual([
      "A change was too large to save. This change was not saved: “Add one”.",
      "It needed a change that was not saved. This change was not saved: “Rename one”.",
    ]);
    expectSame(a);
  });
});

describe("the history after a refused edit", () => {
  it("loses only the refused part of a step typed in one field", async () => {
    seed(addNode(1));
    const a = open();
    const visit = {};
    a.state.edit("Rename", [rename(1, "A")], visit);
    await settle();
    a.tab.condemn = tooLarge();
    a.state.edit("Rename", [rename(1, "AB")], visit);
    a.state.edit("Add two", [addNode(2)]);
    await settle();

    await a.state.undo();
    await a.state.undo();
    await settle();

    expect(a.name(1)).toBe("Node 1");
    expect(a.state.canUndo).toBe(false);
    expectSame(a);
  });

  it("does not let an undo of the lost edit take back something else", async () => {
    seed(addNode(1));
    const a = open();
    a.state.edit("Add two", [addNode(2)]);
    await settle();
    a.tab.condemn = tooLarge();
    a.tab.offline = true;
    a.state.edit("Add three", [addNode(3)]);
    const undone = a.state.undo();
    a.state.edit("Add four", [addNode(4)]);

    await reconnect(a);

    expect(await undone).toBeNull();
    expect(logged().slice(1)).toEqual(["Add two", "Add four"]);
    expect(a.state.undoLabel).toBe("Add four");
    await a.state.undo();
    await settle();
    expect(a.state.undoLabel).toBe("Add two");
    expectSame(a);
  });

  it("brings back what could be redone before the lost edit", async () => {
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    await settle();
    void a.state.undo();
    await settle();
    a.tab.condemn = tooLarge();
    a.state.edit("Add two", [addNode(2)]);
    await settle();

    expect(a.state.redoLabel).toBe("Add one");
    await a.state.redo();
    await settle();
    expect([...server.graph.nodes.keys()]).toEqual([id(1)]);
  });

  it("does not, while a later edit stands", async () => {
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    await settle();
    void a.state.undo();
    await settle();
    a.tab.condemn = tooLarge();
    a.state.edit("Add two", [addNode(2)]);
    a.state.edit("Add three", [addNode(3)]);
    await settle();

    expect(a.state.canRedo).toBe(false);
    expectSame(a);
  });

  it("does once the later edits are lost too, and not what an undo among them took back", async () => {
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    await settle();
    void a.state.undo();
    await settle();
    a.tab.condemn = tooLarge();
    a.state.edit("Add two", [addNode(2)]);
    a.state.edit("Rename two", [rename(2, "Two")]);
    void a.state.undo();
    await settle();

    expect(a.state.redoLabel).toBe("Add one");
    await a.state.redo();
    expect(a.state.canRedo).toBe(false);
    await settle();
    expectSame(a);
  });

  it("keeps a refused undo in its place under a later edit", async () => {
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    await settle();
    a.tab.condemn = new ApiError(400, "malformed", "No.");
    const undone = a.state.undo();
    a.state.edit("Add two", [addNode(2)]);
    await settle();

    expect(await undone).toBeNull();
    expect(a.state.undoLabel).toBe("Add two");
    expect(a.state.canRedo).toBe(false);
    await a.state.undo();
    await settle();
    expect(a.state.undoLabel).toBe("Add one");
    expectSame(a);
  });

  it("offers no redo of an undo that was itself refused", async () => {
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    await settle();
    a.tab.condemn = new ApiError(400, "malformed", "No.");
    const undone = a.state.undo();
    const redone = a.state.redo();
    await settle();

    expect([await undone, await redone]).toEqual([null, null]);
    expect(a.state.undoLabel).toBe("Add one");
    expect(a.state.canRedo).toBe(false);
    expect(a.notices).toHaveLength(1);
    expectSame(a);
  });

  it.each(["undo", "redo"] as const)("gives up a step whose %s is too large, so that older ones can be had", async (which) => {
    const a = open();
    a.state.edit("Add one", [addNode(1)]);
    a.state.edit("Add two", [addNode(2)]);
    await settle();
    if (which === "redo") {
      void a.state.undo();
      void a.state.undo();
      await settle();
    }
    a.tab.condemn = tooLarge();
    const refused = a.state[which]();
    await settle();

    expect(await refused).toBeNull();
    const [undoLabel, redoLabel] = [a.state.undoLabel, a.state.redoLabel];
    expect(which === "undo" ? undoLabel : redoLabel).toBe(which === "undo" ? "Add one" : "Add two");
    void a.state[which]();
    await settle();
    expectSame(a);
  });
});

describe("an edit the server may already have", () => {
  it("is neither applied twice nor dropped when one ahead of it is refused", async () => {
    const a = open();
    a.tab.offline = true;
    a.tab.condemn = tooLarge();
    a.state.edit("Add one", [addNode(1)]);
    a.state.edit("Add two", [addNode(2)]);
    a.state.edit("Add three", [addNode(3)]);
    await settle();
    // A hidden page sends them all, and the second gets there though no answer comes back.
    window.dispatchEvent(new Event("pagehide"));
    server.change(a.tab.sent.find(({ request, keepalive }) => keepalive && request.summary === "Add two")!.request);

    await reconnect(a);

    expect(logged()).toEqual(["Add two", "Add three"]);
    expect(a.notices).toEqual(["A change was too large to save. This change was not saved: “Add one”."]);
    expectSame(a);
  });

  it("is kept when its reply was lost and only the one behind it is refused", async () => {
    const a = open();
    a.tab.loseReplies = 1;
    a.state.edit("Add one", [addNode(1)]);
    a.state.edit("Add two", [addNode(2)]);
    await settle();
    a.tab.condemn = tooLarge();
    await settle(1000);

    expect(logged()).toEqual(["Add one"]);
    expect(a.notices).toEqual(["A change was too large to save. This change was not saved: “Add two”."]);
    expectSame(a);
  });
});

describe("the message about lost changes", () => {
  it("names a change once however often it was saved, and counts ten names after that", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.offline = true;
    for (let n = 1; n <= 12; n += 1) a.state.edit("Edit the description", [describeAs(1, "a".repeat(n))]);
    for (let n = 2; n <= 11; n += 1) a.state.edit(`Name it ${n}`, [rename(1, `${n}`)]);
    await settle();
    seed(remove(1));

    await reconnect(a);

    const names = ["Edit the description", ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `Name it ${n}`)];
    expect(a.notices).toEqual([
      "Something a change was about has been deleted. These changes were not saved: " +
        `${names.map((name) => `“${name}”`).join(", ")}, and 1 more.`,
    ]);
  });
});

describe("what is asked for", () => {
  it("is announced before anything is said about it", async () => {
    seed(addNode(1));
    const a = open();
    const heard: number[] = [];
    const stop = a.store.onTry(() => heard.push(a.notices.length));

    a.state.edit("Rename", [rename(2, "x")]);
    a.state.edit("Rename", [rename(1, "API")]);
    void a.state.undo();
    void a.state.redo();
    stop();
    a.state.edit("Rename", [rename(1, "DB")]);
    await settle();

    expect(heard).toEqual([0, 0, 0, 0]);
  });
});

describe("a deletion the server refuses because it was already done", () => {
  const removeConnection = (n: number): Operation => ({ op: "removeEdge", id: id(n) });

  /** Edits made offline, met on the way back by what another tab did. */
  async function meet(edits: Operation[], elsewhere: Operation[]) {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Delete", edits);
    await settle();
    seed(...elsewhere);
    await reconnect(a);
    expectSame(a);
    return a;
  }

  it("is not told of as lost", async () => {
    seed(addNode(1), addNode(2));

    const a = await meet([remove(1)], [remove(1)]);

    expect(a.notices).toEqual([]);
    expect(a.state.canUndo).toBe(false);
  });

  it("is not either when all it was to remove has gone, contents and connections too", async () => {
    // 1 holds 3; 2 is joined to 4.
    seed(addNode(1), addNode(2), addNode(3, { parentId: id(1) }), addNode(4), addEdge(10, 2, 4));

    const a = await meet([removeConnection(10), remove(1)], [remove(1), removeConnection(10)]);

    expect(a.notices).toEqual([]);
  });

  it("is told of when some of what it was to remove is still there", async () => {
    seed(addNode(1), addNode(2));

    const a = await meet([remove(1), remove(2)], [remove(1)]);

    expect(a.notices).toEqual(["Something a change was about has been deleted. This change was not saved: “Delete”."]);
    expect(a.name(2)).toBe("Node 2");
  });

  it("is told of when what was inside has been moved out, and so is still there", async () => {
    seed(addNode(1), addNode(2, { parentId: id(1) }));

    const a = await meet([remove(1)], [{ op: "updateNode", id: id(2), set: { parentId: null } }, remove(1)]);

    expect(a.notices).toHaveLength(1);
    expect(a.name(2)).toBe("Node 2");
  });

  it("is told of when it was to do something else as well", async () => {
    seed(addNode(1), addNode(2));

    const a = await meet([remove(1), rename(2, "Two")], [remove(1)]);

    expect(a.notices).toHaveLength(1);
  });

  it("is told of when it was refused for another reason", async () => {
    seed(addNode(1));
    const a = open();
    a.tab.condemn = tooLarge();
    a.tab.offline = true;
    a.state.edit("Delete", [remove(1)]);
    await settle();
    seed(remove(1));

    await reconnect(a);

    expect(a.notices).toEqual(["A change was too large to save. This change was not saved: “Delete”."]);
  });

  it("waits for the model to be read, and leaves the others their message", async () => {
    seed(addNode(1), addNode(2), addNode(3));
    const a = open();
    a.tab.offline = true;
    a.state.edit("Delete one", [remove(1)]);
    a.state.edit("Rename two", [rename(2, "Two")]);
    await settle();
    seed(remove(1), remove(2));
    a.tab.failReads = true;

    await reconnect(a);
    expect(a.notices).toEqual([]);
    a.tab.failReads = false;
    await settle(60_000);

    expect(a.notices).toEqual(["Something a change was about has been deleted. This change was not saved: “Rename two”."]);
    expectSame(a);
  });
});
