// What the chat needs of the editor: to know when edits are saved, to save one as the Assistant's, and to hear of it
// being undone.
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { addNode, id, open, rename, seed, server, settle } from "./storeTesting.ts";

/** The answer of settled() once it has one, else undefined. */
function watched(tab: ReturnType<typeof open>) {
  const found: { outcome?: string } = {};
  void tab.store.settled().then((outcome) => (found.outcome = outcome));
  return found;
}

describe("settled", () => {
  it("says saved at once when nothing waits", async () => {
    const a = open();

    await expect(a.store.settled()).resolves.toBe("saved");
  });

  it("waits until everything waiting is saved", async () => {
    const a = open();
    a.tab.delay = () => 100;
    a.state.edit("Add", [addNode(1)]);
    a.state.edit("Add", [addNode(2)]);
    const found = watched(a);

    await settle(150);
    expect(found.outcome).toBeUndefined();

    await settle(100);
    expect(found.outcome).toBe("saved");
    expect(server.graph.nodes.size).toBe(2);
  });

  it("says held when the server cannot be reached, also when asked while it already cannot", async () => {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Add", [addNode(1)]);
    const first = watched(a);
    await settle();
    expect(first.outcome).toBe("held");

    const second = watched(a);
    await settle();
    expect(second.outcome).toBe("held");
  });

  it("says held when the server refuses this website", async () => {
    const a = open();
    a.tab.refuse = new ApiError(403, "forbidden", "No.");
    a.state.edit("Add", [addNode(1)]);

    await expect(a.store.settled()).resolves.toBe("held");
  });

  it("says lost when the server refuses what waits", async () => {
    const a = open();
    a.tab.delay = () => 100;
    a.tab.condemn = new ApiError(422, "not-found", "No.");
    a.state.edit("Add", [addNode(1)]);
    a.state.edit("Add", [addNode(2)]);
    const found = watched(a);

    await settle(150);
    expect(found.outcome).toBe("lost");
  });

  it("says lost when the model turns out to be deleted", async () => {
    const a = open();
    a.tab.offline = true;
    a.state.edit("Add", [addNode(1)]);
    a.tab.offline = false;
    server.state.deleted = true;
    const found = watched(a);
    await a.state.refresh();
    await settle();

    expect(found.outcome).toBe("lost");
  });

  it("says lost when the editor is closed with something unsaved", async () => {
    const a = open();
    a.tab.delay = () => 100;
    a.state.edit("Add", [addNode(1)]);
    const found = watched(a);
    a.store.dispose();
    await settle();

    expect(found.outcome).toBe("lost");
  });
});

describe("an edit by the Assistant", () => {
  it("is saved as theirs, and its undo as the person's own", async () => {
    const a = open();

    a.state.edit("Accept proposal", [addNode(1)], undefined, { author: "Assistant" });
    await settle();
    await a.state.undo();
    await settle();
    await a.state.redo();
    await settle();

    expect(server.log.map((request) => request.author)).toEqual(["Assistant", undefined, undefined]);
    expect("author" in server.log[1]!).toBe(false);
  });

  it("is said to be done once the server has it", async () => {
    const a = open();
    a.tab.offline = true;
    const done = vi.fn();

    a.state.edit("Accept proposal", [addNode(1)], undefined, { done });
    await settle(5000);
    expect(done).not.toHaveBeenCalled();

    a.tab.offline = false;
    await settle(20_000);
    expect(done.mock.calls).toEqual([[null]]);
  });

  it("is said to be refused, with why", async () => {
    const a = open();
    a.tab.refuse = new ApiError(422, "not-found", "That is gone.");
    const done = vi.fn();

    a.state.edit("Accept proposal", [addNode(1)], undefined, { done });
    await settle();

    expect(done.mock.calls).toEqual([[expect.objectContaining({ message: "That is gone." })]]);
  });

  it("is done at once when it changes nothing", () => {
    seed(addNode(1));
    const a = open();
    const done = vi.fn();

    a.state.edit("Accept proposal", [rename(1, "Node 1")], undefined, { done });

    expect(done.mock.calls).toEqual([[null]]);
  });
});

describe("followed", () => {
  it("hears of each undo and redo once the server has it", async () => {
    const a = open();
    const followed = vi.fn();
    a.state.edit("Accept proposal", [addNode(1)], undefined, { followed });
    await settle();
    a.tab.offline = true;

    void a.state.undo();
    await settle(5000);
    expect(followed).not.toHaveBeenCalled();
    a.tab.offline = false;
    await settle(20_000);
    await a.state.redo();
    await a.state.undo();

    expect(followed.mock.calls).toEqual([["undone"], ["redone"], ["undone"]]);
  });

  it("hears of nothing when the server refuses the undo, and of the next one", async () => {
    const a = open();
    const followed = vi.fn();
    a.state.edit("Accept proposal", [addNode(1)], undefined, { followed });
    await settle();

    a.tab.refuse = new ApiError(422, "not-found", "No.");
    await a.state.undo();
    await settle();
    expect(followed).not.toHaveBeenCalled();

    await a.state.undo();
    expect(followed.mock.calls).toEqual([["undone"]]);
  });

  it("hears of nothing when something stands in the way", async () => {
    const a = open();
    const followed = vi.fn();
    a.state.edit("Accept proposal", [addNode(1)], undefined, { followed });
    await settle();
    server.change({
      batchId: id(500),
      sessionId: id(999),
      summary: "Elsewhere",
      operations: [rename(1, "Theirs")],
    });
    await a.state.refresh();

    expect((await a.state.undo())?.length).toBeGreaterThan(0);
    expect(followed).not.toHaveBeenCalled();
  });

  it("hears of nothing when the edit and its undo are both refused", async () => {
    const a = open();
    const followed = vi.fn();
    a.tab.condemn = new ApiError(422, "not-found", "No.");
    a.state.edit("Accept proposal", [addNode(1)], undefined, { followed });
    void a.state.undo();
    await settle();

    expect(followed).not.toHaveBeenCalled();
  });
});

describe("refresh", () => {
  it("says whether it has read the model", async () => {
    const a = open();

    await expect(a.state.refresh()).resolves.toBe(true);
    a.tab.offline = true;
    await expect(a.state.refresh()).resolves.toBe(false);
  });
});
