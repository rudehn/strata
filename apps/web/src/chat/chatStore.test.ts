import type { Operation } from "@strata/core";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { addNode, id, rename, seed, server } from "../editor/storeTesting.ts";
import { advance, asked, listed, modelId, NOTHING, noteOf, openTab, proposalOf, refusals, settle } from "./chatTesting.ts";
import { createChat, openChat } from "./chatStore.ts";
import { read } from "./conversations.ts";
import { isExpected, proposals } from "../editor/proposals.ts";

describe("sending", () => {
  it("says at once that it is under way, and sends the message with its note", async () => {
    const tab = await openTab();

    const sending = tab.state.send("What is this?", NOTHING);

    expect(tab.state.status).toBe("sending");
    expect(tab.said()).toEqual(["user: What is this?"]);
    expect(tab.last?.startedAt).toBe(Date.now());
    await settle();
    expect(asked[0]!.path).toBe(`/api/models/${modelId}/chat`);
    expect(asked[0]!.body.proposal).toBeNull();
    expect(noteOf(asked[0]!)).toEqual({ ...NOTHING, news: [] });
    expect(tab.state.status).toBe("answering");
    await asked[0]!.finish();
    await sending;
  });

  it("shows the answer as it grows, and how long it took", async () => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    const started = tab.state.messages[0]!.startedAt!;

    await answer.say({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "A " });
    expect(tab.said()[1]).toBe("assistant: A ");
    await advance(2000);
    await answer.say({ type: "text-delta", id: "t", delta: "rack." }, { type: "text-end", id: "t" });
    expect(tab.said()[1]).toBe("assistant: A rack.");
    await answer.finish({ tokens: { in: 3, out: 2 } });

    expect(tab.state.status).toBe("idle");
    expect(tab.last).toMatchObject({ startedAt: started, endedAt: started + 2000, message: { tokens: { in: 3, out: 2 } } });
    expect(tab.last?.broken).toBeUndefined();
  });

  it("keeps the conversation as it was first sent, and sends it again unchanged", async () => {
    const tab = await openTab();
    const first = await tab.send("One");
    await first.text("Yes.");
    await first.finish();

    const second = await tab.send("Two");

    expect(second.body.messages.slice(0, 1)).toEqual(first.body.messages);
    expect(second.body.messages).toHaveLength(3);
    await second.finish();
  });

  it("does nothing for a blank message, or while busy", async () => {
    const tab = await openTab();
    await tab.state.send("  \n", NOTHING);
    expect(asked).toHaveLength(0);

    const answer = await tab.send("One");
    await tab.state.send("Two", NOTHING);
    tab.state.startAnew();

    expect(asked).toHaveLength(1);
    expect(tab.said()).toEqual(["user: One"]);
    await answer.finish();
  });

  it("caps what is noted, and counts the rest in more", async () => {
    const tab = await openTab();
    const thing = { kind: "node" as const, id: id(1), name: `${"x".repeat(199)}\u{1F600}` };
    void tab.state.send("These", {
      layer: { id: id(2), name: "y".repeat(500) },
      selected: Array.from({ length: 130 }, () => thing),
      more: 4,
    });
    await settle();

    const note = noteOf(asked[0]!) as unknown as { layer: { name: string }; selected: { name: string }[]; more: number };
    expect(note.layer.name).toBe("y".repeat(200));
    expect(note.selected).toHaveLength(100);
    // Never half of a character that takes two places.
    expect(note.selected[0]!.name).toBe("x".repeat(199));
    expect(note.more).toBe(34);
    await asked[0]!.finish();
  });

  it("waits until edits are saved", async () => {
    const tab = await openTab();
    tab.editor.tab.delay = () => 1000;
    tab.editor.state.edit("Add", [addNode(1)]);

    void tab.state.send("Look", NOTHING);
    await settle();
    expect(asked).toHaveLength(0);
    expect(tab.state.status).toBe("sending");

    await advance(1000);
    expect(server.graph.nodes.size).toBe(1);
    expect(asked).toHaveLength(1);
    await asked[0]!.finish();
  });

  it.each([
    ["cannot be saved yet", "offline"],
    ["is refused", "lost"],
  ])("holds the message back, its text still in the field, when an edit %s", async (_, how) => {
    const tab = await openTab();
    tab.chat.setState({ draft: "Look" });
    if (how === "offline") tab.editor.tab.offline = true;
    else tab.editor.tab.refuse = new ApiError(422, "not-found", "No.");
    tab.editor.state.edit("Add", [addNode(1)]);

    await tab.state.send("Look", NOTHING);

    expect(asked).toHaveLength(0);
    expect(tab.state).toMatchObject({ status: "idle", draft: "Look", messages: [] });
  });

  it("empties the field once the message goes", async () => {
    const tab = await openTab();
    tab.chat.setState({ draft: "Hello" });

    const answer = await tab.send("Hello");

    expect(tab.state.draft).toBe("");
    await answer.finish();
  });

  it("can be stopped while the edits are still being saved", async () => {
    const tab = await openTab();
    tab.editor.tab.delay = () => 30_000;
    tab.editor.state.edit("Add", [addNode(1)]);
    const sending = tab.state.send("Look", NOTHING);
    await settle();

    tab.state.stop();
    await sending;

    expect(asked).toHaveLength(0);
    expect(tab.state).toMatchObject({ status: "idle", draft: "Look", messages: [] });
  });
});

describe("stopping", () => {
  it("ends the answer at once and keeps what has arrived", async () => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    await answer.text("Half");

    tab.state.stop();

    expect(tab.last).toMatchObject({ broken: "stopped" });
    expect(answer.signal.aborted).toBe(true);
    await settle();
    expect(tab.state.status).toBe("idle");
    expect(tab.said()).toEqual(["user: Hello", "assistant: Half"]);
    const next = await tab.send("Again");
    expect(next.body.messages).toHaveLength(3);
    await next.finish();
  });

  it("marks the person's message when nothing had arrived", async () => {
    const tab = await openTab();
    await tab.send("Hello");

    tab.state.stop();
    await settle();

    expect(tab.said()).toEqual(["user: Hello"]);
    expect(tab.last?.broken).toBe("stopped");
  });
});

describe("failures", () => {
  it.each([
    ["unreachable"], ["key"], ["credit"], ["busy"], ["refused"], ["too-long"], ["failed"],
  ])("keeps what was said when the answer fails as %s", async (kind) => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    await answer.text("So");

    await answer.fail({ kind });

    expect(tab.last?.broken).toEqual({ kind });
    expect(tab.said()).toEqual(["user: Hello", "assistant: So"]);
    expect(tab.state.status).toBe("idle");
  });

  it.each([
    [413, { kind: "too-long", code: 413 }],
    [500, { kind: "failed", code: 500 }],
    ["offline" as const, "no-server"],
    [502, "no-server"],
    [503, "no-server"],
    [504, "no-server"],
  ])("says why there is no answer at all: %s", async (refusal, failure) => {
    const tab = await openTab();
    refusals.push(refusal);

    await tab.state.send("Hello", NOTHING);

    expect(tab.said()).toEqual(["user: Hello"]);
    expect(tab.last?.broken).toEqual(failure);
  });

  it("marks an answer that ends without its finish as cut off", async () => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    await answer.text("So");

    await answer.cutOff();

    expect(tab.last?.broken).toBe("cut-off");
  });

  it("tries again without saying the message twice", async () => {
    const tab = await openTab();
    const first = await tab.send("Hello");
    await first.text("So");
    await first.fail({ kind: "busy" });
    await advance(5000);

    void tab.state.retry();

    expect(tab.state.status).toBe("sending");
    expect(tab.said()).toEqual(["user: Hello"]);
    expect(tab.last?.startedAt).toBe(Date.now());
    await settle();
    expect(asked[1]!.body.messages).toEqual(first.body.messages);
    await asked[1]!.text("Here.");
    await asked[1]!.finish();
    expect(tab.said()).toEqual(["user: Hello", "assistant: Here."]);
    expect(tab.state.messages.map(({ broken }) => broken)).toEqual([undefined, undefined]);
  });

  it("keeps the broken answer when it cannot try again for now", async () => {
    const tab = await openTab();
    const first = await tab.send("Hello");
    await first.text("So");
    await first.cutOff();
    tab.editor.tab.offline = true;
    tab.editor.state.edit("Add", [addNode(1)]);

    await tab.state.retry();

    expect(asked).toHaveLength(1);
    expect(tab.said()).toEqual(["user: Hello", "assistant: So"]);
    expect(tab.last?.broken).toBe("cut-off");
  });

  it("has nothing to try again after a good answer", async () => {
    const tab = await openTab();
    await (await tab.send("Hello")).finish();

    await tab.state.retry();

    expect(asked).toHaveLength(1);
  });

  it("goes on at the limit of rounds, leaving the field alone", async () => {
    const tab = await openTab();
    const first = await tab.send("All of it");
    await first.text("Some.");
    await tab.state.goOn();
    await first.finish({ atLimit: true });
    tab.chat.setState({ draft: "Later" });

    void tab.state.goOn();
    await settle();

    expect(tab.said().at(-1)).toBe("user: Go on.");
    expect(noteOf(asked[1]!)).toEqual({ ...NOTHING, news: [] });
    expect(tab.state.draft).toBe("Later");
    await asked[1]!.finish();
    await tab.state.goOn();
    expect(asked).toHaveLength(2);
  });
});

describe("what is kept", () => {
  it("is written at most every 500 ms during an answer, and at its end", async () => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    const kept = async () => (await read(modelId))!.entries.length;

    await answer.text("One");
    expect(await kept()).toBe(1);
    await advance(499);
    expect(await kept()).toBe(1);
    await advance(1);
    expect(await kept()).toBe(2);
    await answer.finish();
    expect((await read(modelId))!.entries[1]!.endedAt).toBeDefined();
  });

  it("is there after a reload, with the open proposal", async () => {
    const tab = await openTab();
    const answer = await tab.send("Add a disk");
    const proposal = proposalOf(addNode(1));
    await answer.propose(proposal);
    await answer.text("Proposed.");
    await answer.finish();

    const again = await openTab();

    expect(again.said()).toEqual(["user: Add a disk", "assistant: Proposed."]);
    expect(again.state.proposal).toEqual({ proposal, unfinished: false });
    const next = await again.send("Call it Vault");
    expect(next.body.proposal).toEqual(proposal);
    await next.finish();
  });

  it("marks an answer that a reload cut off, once its lease has run out", async () => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    await answer.text("So");
    await advance(500);
    // The page goes: its timers with it, the lease's renewal too.
    vi.clearAllTimers();

    const again = await openTab();
    expect(again.state.status).toBe("elsewhere");
    await advance(11_000);

    expect(again.state.status).toBe("idle");
    expect(again.said()).toEqual(["user: Hello", "assistant: So"]);
    expect(again.last?.broken).toBe("cut-off");
    const next = await again.send("Still there?");
    expect(next.body.messages).toHaveLength(3);
    await next.finish();
  });

  it("starts anew", async () => {
    const tab = await openTab();
    const answer = await tab.send("Add a disk");
    await answer.propose(proposalOf(addNode(1)));
    await answer.finish();

    tab.state.startAnew();
    await settle();

    expect(tab.state).toMatchObject({ messages: [], proposal: null });
    await settle();
    expect((await openTab()).state).toMatchObject({ messages: [], proposal: null });
  });

  it("says when it cannot be kept, and works all the same", async () => {
    vi.stubGlobal("indexedDB", { open: () => { throw new DOMException("No.", "QuotaExceededError"); } });
    const tab = await openTab();
    expect(tab.state.notKept).toBe(true);

    const answer = await tab.send("Hello");
    await answer.text("Yes.");
    await answer.finish();

    expect(tab.said()).toEqual(["user: Hello", "assistant: Yes."]);
    expect(tab.state.notKept).toBe(true);
  });

  it("keeps it all once the storage takes it again", async () => {
    const storage = indexedDB;
    const tab = await openTab();
    await (await tab.send("One")).finish();
    vi.stubGlobal("indexedDB", { open: () => { throw new DOMException("Full.", "QuotaExceededError"); } });
    await (await tab.send("Two")).finish();
    expect(tab.state.notKept).toBe(true);

    vi.stubGlobal("indexedDB", storage);
    await (await tab.send("Three")).finish();

    expect(tab.state.notKept).toBe(false);
    expect((await openTab()).said().filter((line) => line.startsWith("user"))).toEqual(["user: One", "user: Two", "user: Three"]);
  });

  it("forgets the conversations of models that are gone for good", async () => {
    const gone = modelId.replace(/^2/, "3");
    const trashed = modelId.replace(/^2/, "4");
    for (const other of [gone, trashed]) {
      const chat = createChat(other, (await openTab()).editor.store).store;
      await settle();
      void chat.getState().send("Hello", NOTHING);
      await settle();
      await asked.at(-1)!.finish();
    }
    listed.trash = [trashed];

    await openTab();

    expect(await read(gone)).toBeUndefined();
    expect(await read(trashed)).toBeDefined();
  });

  it("is the same chat when the model is opened again in the tab, with its answer still running", async () => {
    const tab = await openTab();
    const chat = openChat(modelId, tab.editor.store);
    await settle();
    void chat.getState().send("Hello", NOTHING);
    await settle();

    expect(openChat(modelId.toUpperCase(), tab.editor.store)).toBe(chat);
    expect(chat.getState().status).toBe("answering");
    await asked[0]!.finish();
  });
});

describe("what the canvas is given", () => {
  const drawn = () => proposals.getState()[modelId];

  it("is the open proposal, also after a reload, until it is discarded", async () => {
    const { tab, proposal } = await proposed();
    expect(drawn()).toEqual(proposal);

    proposals.setState({}, true);
    expect(isExpected(modelId)).toBe(true);
    await openTab();
    expect(drawn()).toEqual(proposal);

    tab.state.discard();
    await settle();
    expect(drawn()).toBeNull();
    expect(isExpected(modelId)).toBe(false);
  });

  it("is nothing once there is none to be had", async () => {
    localStorage.setItem(`strata.proposal.${modelId}`, "1");

    await openTab();

    expect(drawn()).toBeNull();
    expect(localStorage.getItem(`strata.proposal.${modelId}`)).toBeNull();
  });
});

/** A tab with a proposal that adds node 1, from an answer that ended well. */
async function proposed(operations = [addNode(1)]) {
  const tab = await openTab();
  const answer = await tab.send("Propose");
  const proposal = proposalOf(...operations);
  await answer.propose(proposal);
  await answer.text("Proposed.");
  await answer.finish();
  return { tab, proposal };
}

describe("accepting", () => {
  it("makes the change as the Assistant's, once, and tells of it with the next message only", async () => {
    const { tab } = await proposed();

    await tab.state.accept();

    expect(server.graph.nodes.has(id(1))).toBe(true);
    expect(server.log.map((request) => request.author)).toEqual(["Assistant"]);
    expect(tab.state.proposal).toBeNull();
    expect(tab.last?.events).toEqual([{ what: "accepted" }]);
    const next = await tab.send("Thanks");
    expect(noteOf(next).news).toEqual(["accepted"]);
    expect(next.body.proposal).toBeNull();
    await next.finish();
    const after = await tab.send("More");
    expect(noteOf(after).news).toEqual([]);
    await after.finish();
  });

  it("takes back with one undo, and tells of undo and redo", async () => {
    const { tab } = await proposed([addNode(1), addNode(2)]);
    await tab.state.accept();

    await tab.editor.state.undo();
    await settle();
    expect(server.graph.nodes.size).toBe(0);
    await tab.editor.state.redo();
    await settle();

    expect(tab.last?.events?.map(({ what }) => what)).toEqual(["accepted", "undone", "redone"]);
    const next = await tab.send("Well");
    expect(noteOf(next).news).toEqual(["accepted", "undone", "redone"]);
    await next.finish();
  });

  it("keeps at most 100 pieces of news, the latest", async () => {
    const { tab } = await proposed();
    await tab.state.accept();
    for (let turn = 0; turn < 55; turn++) {
      await tab.editor.state.undo();
      await tab.editor.state.redo();
    }
    await settle();

    const next = await tab.send("Well");

    expect(noteOf(next).news).toHaveLength(100);
    expect(noteOf(next).news.at(-1)).toBe("redone");
    await next.finish();
  });

  it("counts only once the server has saved it", async () => {
    const { tab } = await proposed();
    tab.editor.tab.serverErrors = 1000;

    const accepting = tab.state.accept();
    await settle();
    expect(tab.state).toMatchObject({ status: "accepting", proposal: null });
    expect(tab.editor.name(1)).toBe("Node 1");
    expect(tab.last?.events).toBeUndefined();
    // Still the proposal, for whoever reads it after this page is gone.
    expect((await read(modelId))!.proposal).not.toBeNull();

    tab.editor.tab.serverErrors = 0;
    await advance(20_000);
    await accepting;
    expect(tab.last?.events).toEqual([{ what: "accepted" }]);
  });

  it("says that it was not made when the server refuses, and keeps the proposal", async () => {
    const { tab, proposal } = await proposed();
    tab.editor.tab.refuse = new ApiError(422, "not-found", "Something this was about has been deleted.");

    await tab.state.accept();

    expect(tab.last?.events).toEqual([{ what: "not-made", reason: "Something this was about has been deleted." }]);
    expect(tab.state).toMatchObject({ status: "idle", proposal: { proposal } });
    const next = await tab.send("Well");
    expect(noteOf(next).news).toEqual([]);
    await next.finish();
  });

  it("needs anyway once something it sets has changed, also in a change this tab has not read", async () => {
    seed(addNode(1));
    const { tab } = await proposed([rename(1, "Vault")]);
    server.change({ batchId: id(500), sessionId: id(999), summary: "Elsewhere", operations: [rename(1, "Theirs")] });

    await tab.state.accept();

    expect(server.graph.nodes.get(id(1))!.name).toBe("Theirs");
    expect(tab.state.proposal).not.toBeNull();
    expect(tab.last?.events).toBeUndefined();

    await tab.state.accept(tab.editor.state.graph);
    expect(server.graph.nodes.get(id(1))!.name).toBe("Vault");
    expect(tab.state.proposal).toBeNull();
  });

  const elsewhere = (batch: number, operation: Operation) =>
    server.change({ batchId: id(batch), sessionId: id(999), summary: "Elsewhere", operations: [operation] });

  it("asks again when more would be removed than was shown, also anyway", async () => {
    seed(addNode(1), addNode(2, { parentId: id(1) }));
    const { tab } = await proposed([{ op: "removeNode", id: id(1) }]);
    elsewhere(500, addNode(3, { parentId: id(1) }));

    await tab.state.accept();
    expect(tab.state.notDone).toBe("changed");
    const shown = tab.editor.state.graph;
    elsewhere(501, addNode(4, { parentId: id(1) }));
    await tab.state.accept(shown);

    expect(server.graph.nodes.size).toBe(4);
    expect(tab.state).toMatchObject({ status: "idle", notDone: "again" });
    expect(tab.state.proposal).not.toBeNull();
    expect(tab.editor.state.graph.nodes.size).toBe(4);

    await tab.state.accept(tab.editor.state.graph);
    expect(server.graph.nodes.size).toBe(0);
  });

  it("asks again when something else it sets has been written over since it was shown, also anyway", async () => {
    seed(addNode(1));
    const { tab } = await proposed([{ op: "updateNode", id: id(1), set: { name: "Vault", description: "Ours" } }]);
    elsewhere(500, rename(1, "Modem"));

    await tab.state.accept();
    const shown = tab.editor.state.graph;
    elsewhere(501, { op: "updateNode", id: id(1), set: { description: "Theirs" } });
    await tab.state.accept(shown);

    expect(server.graph.nodes.get(id(1))).toMatchObject({ name: "Modem", description: "Theirs" });
    expect(tab.state).toMatchObject({ status: "idle", notDone: "again" });
  });

  it("accepts anyway although something it leaves alone has changed since it was shown", async () => {
    seed(addNode(1), addNode(2));
    const { tab } = await proposed([rename(1, "Vault")]);
    elsewhere(500, rename(1, "Modem"));
    await tab.state.accept();
    const shown = tab.editor.state.graph;
    elsewhere(501, rename(2, "Other"));

    await tab.state.accept(shown);

    expect(server.graph.nodes.get(id(1))!.name).toBe("Vault");
  });

  it("asks before removing more than the proposal was made against, without anyway", async () => {
    seed(addNode(1));
    const { tab } = await proposed([{ op: "removeNode", id: id(1) }]);
    elsewhere(500, addNode(2, { parentId: id(1) }));

    await tab.state.accept();

    expect(server.graph.nodes.size).toBe(2);
    expect(tab.state.notDone).toBe("changed");
  });

  it("does nothing for a proposal that no longer fits, not even anyway", async () => {
    seed(addNode(1));
    const { tab } = await proposed([rename(1, "Vault")]);
    server.change({ batchId: id(500), sessionId: id(999), summary: "Elsewhere", operations: [{ op: "removeNode", id: id(1) }] });

    await tab.state.accept(tab.editor.state.graph);

    expect(server.log).toHaveLength(2);
    expect(tab.state).toMatchObject({ status: "idle", proposal: { unfinished: false } });
  });

  it("waits while an answer runs", async () => {
    const { tab } = await proposed();
    const answer = await tab.send("And?");

    await tab.state.accept();
    tab.state.discard();

    expect(server.graph.nodes.size).toBe(0);
    expect(tab.state.proposal).not.toBeNull();
    await answer.finish();
  });

  it("discards, and tells of it", async () => {
    const { tab } = await proposed();

    tab.state.discard();

    expect(tab.state.proposal).toBeNull();
    expect(tab.last?.events).toEqual([{ what: "discarded" }]);
    await settle();
    expect((await read(modelId))!.proposal).toBeNull();
    const next = await tab.send("No");
    expect(noteOf(next).news).toEqual(["discarded"]);
    expect(next.body.proposal).toBeNull();
    await next.finish();
  });

  it("reads the model again when a proposal was made against a later one", async () => {
    const tab = await openTab();
    const answer = await tab.send("Propose");
    seed(addNode(5));

    await answer.propose(proposalOf(rename(5, "Vault")), server.revision);

    expect(tab.editor.name(5)).toBe("Node 5");
    await answer.finish();
  });
});

describe("an answer that breaks off after the proposal was cleared", () => {
  const breaks = {
    stop: (tab: Awaited<ReturnType<typeof openTab>>) => tab.state.stop(),
    failure: () => asked.at(-1)!.fail({ kind: "busy" }),
    "cut off": () => asked.at(-1)!.cutOff(),
    reload: async () => {
      await advance(500);
      vi.clearAllTimers();
    },
  };

  it.each(Object.keys(breaks) as (keyof typeof breaks)[])("brings the proposal back: %s", async (how) => {
    const { tab, proposal } = await proposed();
    const answer = await tab.send("Start again");
    await answer.propose(null);
    await answer.text("Cleared.");
    expect(tab.state.proposal).toBeNull();

    await breaks[how](tab);
    const now = how === "reload" ? await openTab() : tab;
    if (how === "reload") await advance(11_000);
    await settle();

    expect(now.state.proposal).toEqual({ proposal, unfinished: false });
    const next = await now.send("Go on then");
    expect(next.body.proposal).toEqual(proposal);
    expect(noteOf(next).news).toEqual(["broken"]);
    await next.finish();
  });

  it("is brought back by the tab that takes over from one that closed", async () => {
    const { tab, proposal } = await proposed();
    const other = await openTab();
    const answer = await tab.send("Start again");
    await answer.propose(null);
    await advance(500);
    expect(other.state.status).toBe("elsewhere");
    expect(other.state.proposal).toBeNull();

    // The first tab closes: nothing renews its lease any more. The other one's timers start again.
    vi.clearAllTimers();
    const taking = await openTab();
    await advance(11_000);

    expect(taking.state.proposal).toEqual({ proposal, unfinished: false });
    const next = await taking.send("Go on then");
    expect(noteOf(next).news).toEqual(["broken"]);
    await next.finish();
  });

  it("keeps what was proposed anew, marked unfinished, and says so too", async () => {
    const { tab } = await proposed();
    const answer = await tab.send("Another");
    const another = proposalOf(addNode(2));
    await answer.propose(null);
    await answer.propose(another);

    await answer.cutOff();

    expect(tab.state.proposal).toEqual({ proposal: another, unfinished: true });
    const next = await tab.send("Well");
    expect(noteOf(next).news).toEqual(["broken"]);
    // A later answer that changes nothing has finished nothing.
    await next.finish();
    expect(tab.state.proposal?.unfinished).toBe(true);
  });

  it("stays cleared after an answer that ended properly", async () => {
    const { tab } = await proposed();
    const answer = await tab.send("Drop it");
    await answer.propose(null);
    await answer.finish();

    expect(tab.state.proposal).toBeNull();
    const next = await tab.send("Good");
    expect(noteOf(next).news).toEqual([]);
    await next.finish();
  });

  it("says nothing of a broken answer that had not touched the proposal", async () => {
    const { tab, proposal } = await proposed();
    const answer = await tab.send("What?");
    await answer.cutOff();

    expect(tab.state.proposal).toEqual({ proposal, unfinished: false });
    const next = await tab.send("Well");
    expect(noteOf(next).news).toEqual([]);
    await next.finish();
  });

  it("tries again from what stood when the message was sent, and says nothing of the broken answer", async () => {
    const { tab, proposal } = await proposed();
    const answer = await tab.send("Add another");
    await answer.propose(proposalOf(addNode(1), addNode(2)));
    await answer.cutOff();
    expect(tab.state.proposal?.unfinished).toBe(true);

    void tab.state.retry();
    await settle();

    expect(asked.at(-1)!.body.proposal).toEqual(proposal);
    expect(tab.state.proposal).toEqual({ proposal, unfinished: false });
    await asked.at(-1)!.finish();
    const next = await tab.send("Well");
    expect(noteOf(next).news).toEqual([]);
    await next.finish();
  });

  it("does not bring back what was discarded after the break, when tried again", async () => {
    const { tab } = await proposed();
    const answer = await tab.send("Add another");
    await answer.propose(proposalOf(addNode(1), addNode(2)));
    await answer.cutOff();
    tab.state.discard();

    void tab.state.retry();
    await settle();

    expect(asked.at(-1)!.body.proposal).toBeNull();
    await asked.at(-1)!.finish();
  });
});

describe.each([
  ["with Web Locks", true],
  ["over plain HTTP, without them", false],
])("two tabs %s", (_, locks) => {
  async function tabs() {
    if (locks) vi.stubGlobal("navigator", { locks: (await import("node:worker_threads")).locks });
    return [await openTab(), await openTab()] as const;
  }

  it("show one conversation, and only one of them sends at a time", async () => {
    const [a, b] = await tabs();
    const answer = await a.send("Hello");
    await settle();
    expect(b.state.status).toBe("elsewhere");
    await b.state.send("Me too", NOTHING);
    expect(asked).toHaveLength(1);

    await answer.text("Yes.");
    await advance(500);
    expect(b.said()).toEqual(["user: Hello", "assistant: Yes."]);
    // Long past one lease.
    await advance(60_000);
    expect(b.state.status).toBe("elsewhere");
    await answer.finish();
    await advance(1000);

    expect(b.state.status).toBe("idle");
    const next = await b.send("Me now");
    expect(next.body.messages).toHaveLength(3);
    await next.finish();
    await advance(1000);
    expect(a.said()).toEqual(b.said());
  });

  it("does not let both send at the same moment", async () => {
    const [a, b] = await tabs();

    void a.state.send("From A", NOTHING);
    void b.state.send("From B", NOTHING);
    await settle();

    expect(asked).toHaveLength(1);
    const lost = a.state.status === "elsewhere" ? a : b;
    expect(lost.state.draft).toMatch(/^From [AB]$/);
    await asked[0]!.finish();
    await advance(1000);
  });

  it("does not accept a proposal twice", async () => {
    const [a, b] = await tabs();
    const answer = await a.send("Propose");
    await answer.propose(proposalOf(addNode(1)));
    await answer.finish();
    await advance(1000);

    await Promise.all([a.state.accept(), b.state.accept()]);
    await advance(1000);
    await b.state.accept();

    expect(server.log).toHaveLength(1);
    expect(a.state.proposal).toBeNull();
    expect(b.state.proposal).toBeNull();
  });
});

describe("a lease whose holder died", () => {
  it("is taken over after 10 seconds", async () => {
    const tab = await openTab();
    await tab.send("Hello");
    vi.clearAllTimers();
    const other = await openTab();
    await advance(8000);
    await other.state.send("Me", NOTHING);
    expect(other.state.status).toBe("elsewhere");
    expect(asked).toHaveLength(1);

    await advance(3000);

    const next = await other.send("Me");
    await next.finish();
  });
});

describe("a message held back", () => {
  async function held() {
    const tab = await openTab();
    tab.editor.tab.delay = () => 30_000;
    tab.editor.state.edit("Add", [addNode(1)]);
    return tab;
  }

  it("goes back before what was typed meanwhile, when stopped", async () => {
    const tab = await held();
    const sending = tab.state.send("First long text", NOTHING);
    tab.chat.setState({ draft: "Second" });

    tab.state.stop();
    await sending;

    expect(tab.state).toMatchObject({ draft: "First long text\n\nSecond", messages: [], notDone: null });
  });

  it.each([
    ["offline", "held"],
    ["refused", "lost"],
  ] as const)("says why, and goes back before what was typed: %s", async (how, why) => {
    const tab = await openTab();
    if (how === "offline") tab.editor.tab.offline = true;
    else tab.editor.tab.refuse = new ApiError(422, "not-found", "No.");
    tab.editor.state.edit("Add", [addNode(1)]);

    const sending = tab.state.send("First", NOTHING);
    tab.chat.setState({ draft: "Second" });
    await sending;

    expect(tab.state).toMatchObject({ draft: "First\n\nSecond", notDone: why });
  });

  it("says why when another tab has the conversation", async () => {
    const tab = await openTab();
    const other = await openTab();

    void tab.state.send("From here", NOTHING);
    const sending = other.state.send("First", NOTHING);
    other.chat.setState({ draft: "Second" });
    await sending;
    await settle();

    expect(other.state).toMatchObject({ draft: "First\n\nSecond", notDone: "elsewhere" });
    await asked[0]!.finish();
  });

  it("is not lost to a fault", async () => {
    const tab = await openTab();
    vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementationOnce(() => {
      throw new Error("No.");
    });

    await expect(tab.state.send("First", NOTHING)).rejects.toThrow("No.");

    expect(tab.state).toMatchObject({ status: "idle", draft: "First", messages: [] });
  });

  it("has its reason cleared by the next action", async () => {
    const tab = await openTab();
    tab.editor.tab.offline = true;
    tab.editor.state.edit("Add", [addNode(1)]);
    await tab.state.send("First", NOTHING);
    tab.editor.tab.offline = false;
    await advance(20_000);

    const answer = await tab.send("First");

    expect(tab.state.notDone).toBeNull();
    await answer.finish();
  });
});

describe("with site data blocked", () => {
  const refuse = () => Promise.reject(new DOMException("Blocked.", "SecurityError"));

  it.each([
    ["storage and locks", true],
    ["locks alone", false],
  ])("works without them: %s refuse", async (_, storage) => {
    if (storage) {
      vi.stubGlobal("indexedDB", {
        open: () => {
          throw new DOMException("Blocked.", "SecurityError");
        },
      });
    }
    vi.stubGlobal("navigator", { locks: { request: refuse, query: refuse } });
    const tab = await openTab();

    const answer = await tab.send("Hello");
    await answer.text("Yes.");
    await answer.finish();

    expect(tab.said()).toEqual(["user: Hello", "assistant: Yes."]);
    expect(tab.state).toMatchObject({ status: "idle", notKept: storage });
  });

  it("still lets only one of two tabs send, by the lease", async () => {
    vi.stubGlobal("navigator", { locks: { request: refuse, query: refuse } });
    const a = await openTab();
    const b = await openTab();
    const answer = await a.send("Hello");

    expect(b.state.status).toBe("elsewhere");
    await answer.finish();
    await advance(1000);
    expect(b.state.status).toBe("idle");
  });
});

describe("a tab that lost its lease", () => {
  /** Tab A is answering and then sleeps past its lease; tab B takes over and sends. */
  async function takenOver() {
    const a = await openTab();
    const first = await a.send("From A");
    await first.text("A says");
    await advance(500);
    vi.clearAllTimers();
    const b = await openTab();
    await advance(11_000);
    const second = await b.send("From B");
    await second.text("B says");
    await advance(500);
    return { a, b, first, second };
  }
  const stored = async () => (await read(modelId))!;
  const record = async () => JSON.stringify((await stored()).entries.map(({ raw }) => raw));

  it("gives up its answer and reads the record", async () => {
    const { a, b, first, second } = await takenOver();

    await first.text("more of A");
    await advance(500);

    expect(first.signal.aborted).toBe(true);
    expect(a.state.status).toBe("elsewhere");
    expect(a.said()).toEqual(b.said());
    expect(await record()).not.toContain("more of A");
    await second.finish();
    await advance(1000);
    expect(a.said()).toEqual(["user: From A", "assistant: A says", "user: From B", "assistant: B says"]);
  });

  it("changes nothing of the other's turn when its answer ends or proposes", async () => {
    seed(addNode(1));
    // The first tab is not told, and learns it only as it writes.
    const post = vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => {});
    const { first, second } = await takenOver();
    post.mockRestore();
    const theirs = proposalOf(rename(1, "Theirs"));
    await second.propose(theirs);
    await advance(500);

    await first.propose(proposalOf(rename(1, "Mine")));
    await first.finish();
    await advance(500);

    expect(await stored()).toMatchObject({ proposal: { proposal: theirs }, turn: { running: true } });
    await second.finish();
    expect((await stored()).entries.at(-1)!.endedAt).toBeDefined();
  });

  it("clears only the proposal it accepted", async () => {
    seed(addNode(1));
    const { tab: a } = await proposed([rename(1, "Mine")]);
    a.editor.tab.serverErrors = 1000;
    const accepting = a.state.accept();
    await settle();
    vi.clearAllTimers();
    const b = await openTab();
    await advance(11_000);
    b.state.discard();
    const answer = await b.send("Another");
    const theirs = proposalOf(rename(1, "Theirs"));
    await answer.propose(theirs);
    await answer.finish();

    a.editor.tab.serverErrors = 0;
    window.dispatchEvent(new Event("online"));
    await settle();
    await accepting;
    await settle();

    expect((await stored()).proposal?.proposal).toEqual(theirs);
  });

  it("keeps its lease for as long as something arrives, timers or none", async () => {
    const tab = await openTab();
    const answer = await tab.send("Hello");
    vi.clearAllTimers();
    vi.setSystemTime(Date.now() + 60_000);

    await answer.text("Still here");

    expect((await stored()).lease!.until).toBeGreaterThan(Date.now());
    await answer.finish();
  });
});

describe("a proposal that is already made", () => {
  // As after a reload between the saving of an accepted change and the noting of it.
  it.each([
    ["adds", [], [addNode(1)]],
    ["sets", [addNode(1)], [rename(1, "Vault")]],
    ["removes", [addNode(1)], [{ op: "removeNode" as const, id: id(1) }]],
  ])("is only marked as accepted, when it %s", async (_, there, operations) => {
    if (there.length > 0) seed(...there);
    const { tab } = await proposed(operations);
    server.change({ batchId: id(500), sessionId: id(999), summary: "Accept proposal", operations });
    const changes = server.log.length;

    await tab.state.accept();

    expect(tab.state).toMatchObject({ notDone: null, proposal: null });
    expect(server.log).toHaveLength(changes);
    expect(tab.last?.events).toEqual([{ what: "accepted" }]);
  });
});

describe("asking again", () => {
  const AGAIN = "Propose that again, for the model as it is now.";

  it("sends a message without the open proposal, which is told to be discarded", async () => {
    const { tab } = await proposed();

    const asking = tab.state.askAgain(NOTHING);
    await settle();

    const request = asked.at(-1)!;
    expect(tab.said().at(-1)).toBe(`user: ${AGAIN}`);
    expect(request.body.proposal).toBeNull();
    expect(noteOf(request).news).toEqual(["discarded"]);
    expect(tab.state.proposal).toBeNull();
    await request.propose(proposalOf(addNode(2)));
    await request.finish();
    await asking;
    expect(tab.state.proposal?.proposal.operations).toEqual([addNode(2)]);
  });

  it("leaves none when the answer proposes nothing", async () => {
    const { tab } = await proposed();

    void tab.state.askAgain(NOTHING);
    await settle();
    await asked.at(-1)!.text("It is not needed any more.");
    await asked.at(-1)!.finish();

    expect(tab.state.proposal).toBeNull();
    expect((await read(modelId))!.proposal).toBeNull();
  });

  it("brings the old one back when the answer breaks off, and drops it anew on trying again", async () => {
    const { tab, proposal } = await proposed();

    void tab.state.askAgain(NOTHING);
    await settle();
    await asked.at(-1)!.cutOff();
    expect(tab.state.proposal?.proposal).toEqual(proposal);

    void tab.state.retry();
    await settle();
    expect(asked.at(-1)!.body.proposal).toBeNull();
    await asked.at(-1)!.cutOff();
    expect(tab.state.proposal?.proposal).toEqual(proposal);
  });

  it("keeps the proposal when the message cannot be sent", async () => {
    const { tab, proposal } = await proposed();
    tab.editor.tab.offline = true;
    tab.editor.state.edit("Add", [addNode(5)]);

    void tab.state.askAgain(NOTHING);
    await advance(20_000);

    expect(tab.state.notDone).toBe("held");
    expect(tab.state.proposal?.proposal).toEqual(proposal);
    expect(tab.state.draft).toBe("");
  });
});

describe("accept says why it did nothing", () => {
  it("changes nothing when the model cannot be read", async () => {
    seed(addNode(1));
    const { tab, proposal } = await proposed([rename(1, "Vault")]);
    tab.editor.tab.offline = true;
    server.change({ batchId: id(500), sessionId: id(999), summary: "Elsewhere", operations: [rename(1, "Theirs")] });

    await tab.state.accept();

    expect(tab.state).toMatchObject({ status: "idle", notDone: "unreachable", proposal: { proposal } });
    expect(tab.editor.name(1)).toBe("Node 1");
    tab.editor.tab.offline = false;
    await advance(20_000);
    expect(server.graph.nodes.get(id(1))!.name).toBe("Theirs");
  });

  it.each([
    ["changed", rename(1, "Theirs")],
    ["broken", { op: "removeNode" as const, id: id(1) }],
  ])("because the model has: %s", async (why, meanwhile) => {
    seed(addNode(1));
    const { tab } = await proposed([rename(1, "Vault")]);
    server.change({ batchId: id(500), sessionId: id(999), summary: "Elsewhere", operations: [meanwhile] });

    await tab.state.accept();

    expect(tab.state.notDone).toBe(why);
    tab.state.discard();
    expect(tab.state.notDone).toBeNull();
  });

  it("because another tab changed the proposal", async () => {
    const { tab } = await proposed();
    const other = await openTab();
    // This one does not hear of what follows.
    vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => {});
    const answer = await other.send("Another");
    await answer.propose(proposalOf(addNode(2)));
    await answer.finish();

    await tab.state.accept();

    expect(tab.state.notDone).toBe("replaced");
    expect(server.graph.nodes.size).toBe(0);
  });
});

describe("after a write that failed", () => {
  it("writes each change once", async () => {
    const { tab } = await proposed();
    await tab.state.accept();
    await settle();
    vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
      throw new DOMException("Full.", "QuotaExceededError");
    });
    await tab.editor.state.undo();
    await settle();
    expect(tab.state.notKept).toBe(true);
    tab.editor.tab.serverErrors = 1000;
    void tab.editor.state.redo();
    void tab.editor.state.undo();
    await settle();

    tab.editor.tab.serverErrors = 0;
    window.dispatchEvent(new Event("online"));
    await settle();

    const stored = (await read(modelId))!;
    const whats = ["accepted", "undone", "redone", "undone"];
    expect(stored.entries.at(-1)!.events?.map(({ what }) => what)).toEqual(whats);
    expect(stored.news).toEqual(whats);
    expect(tab.state.notKept).toBe(false);
  });
});

describe("tidying and starting anew", () => {
  it("forgets only what two looks miss", async () => {
    const other = modelId.replace(/^2/, "5");
    const chat = createChat(other, (await openTab()).editor.store).store;
    await settle();
    void chat.getState().send("Hello", NOTHING);
    await settle();
    await asked.at(-1)!.finish();
    // Moving to or from the trash between the two lists, it is in neither, once.
    listed.laterModels = [other];

    await openTab();

    expect(await read(other)).toBeDefined();
  });

  it("does not empty what another tab has just begun to answer", async () => {
    const a = await openTab();
    const b = await openTab();

    void a.state.send("Hello", NOTHING);
    b.state.startAnew();
    await settle();

    expect((await read(modelId))!.entries).toHaveLength(1);
    expect(b.state.notDone).toBe("elsewhere");
    await asked[0]!.finish();
  });
});

describe("what cannot start on a record that has moved on", () => {
  const broken = () => ({
    open: () => {
      throw new DOMException("Full.", "QuotaExceededError");
    },
  });
  const stored = async () => (await read(modelId))!;
  const messages = async () => (await stored()).entries.map(({ raw }) => (raw as { id: string }).id);

  /** Tab A has a whole answer that it cannot write, and then storage works again. */
  async function unwritten() {
    const storage = indexedDB;
    const a = await openTab();
    await (await a.send("Before")).finish();
    vi.stubGlobal("indexedDB", broken());
    const answer = await a.send("Unwritten");
    await answer.text("Yes.");
    await answer.finish();
    vi.stubGlobal("indexedDB", storage);
    return { a, b: await openTab() };
  }

  it("gives the message back to the field, and leaves another tab's running turn alone", async () => {
    const { a, b } = await unwritten();

    const answer = await b.send("From B");
    await answer.text("B says");
    await advance(500);

    expect(a.state).toMatchObject({ draft: "Unwritten", notDone: "elsewhere" });
    expect(a.said()).toEqual(b.said());
    await answer.finish();
    await advance(1000);
    expect(b.said()).toEqual(["user: Before", "user: From B", "assistant: B says"]);
    expect(await messages()).toHaveLength(3);
  });

  it("gives the message back also when the other tab's turn is over", async () => {
    const { a, b } = await unwritten();
    const post = vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => {});
    const answer = await b.send("From B");
    const theirs = proposalOf(addNode(2));
    await answer.propose(theirs);
    await answer.finish();
    post.mockRestore();
    const before = await messages();

    // Its next message writes what is in line.
    const next = await a.send("Next");

    expect(a.state).toMatchObject({ draft: "Unwritten", notDone: "elsewhere" });
    expect(a.said()).toEqual(["user: Before", "user: From B", "user: Next"]);
    expect((await messages()).slice(0, 2)).toEqual(before);
    expect(next.body.proposal).toEqual(theirs);
    await next.finish();
  });

  it.each(["running", "over"])("does not begin once its lease went to another while saving, whose turn is %s", async (how) => {
    const a = await openTab();
    a.editor.tab.delay = () => 5000;
    a.editor.state.edit("Add", [addNode(1)]);
    const sending = a.state.send("From A", NOTHING);
    await settle();
    // Asleep: the clock moves and no timer runs.
    vi.setSystemTime(Date.now() + 11_000);
    const b = await openTab();
    const answer = await b.send("From B");
    if (how === "over") await answer.finish();

    await advance(5000);
    await sending;

    expect(a.state).toMatchObject({ draft: "From A", notDone: "elsewhere" });
    expect(asked).toHaveLength(1);
    expect((await stored()).entries[0]!.raw).toMatchObject({ parts: [{ text: "From B" }, { type: "data-note" }] });
    expect(await messages()).toHaveLength(1);
    await answer.finish();
  });

  it("keeps the broken message in the conversation when trying again loses its lease while saving", async () => {
    const a = await openTab();
    await (await a.send("Hello")).cutOff();
    a.editor.tab.delay = () => 5000;
    a.editor.state.edit("Add", [addNode(1)]);
    const retrying = a.state.retry();
    await settle();
    vi.setSystemTime(Date.now() + 11_000);
    const b = await openTab();
    const answer = await b.send("From B");

    await advance(5000);
    await retrying;

    expect(a.state.notDone).toBe("elsewhere");
    expect(asked).toHaveLength(2);
    expect((await stored()).turn).toMatchObject({ running: true });
    await answer.finish();
    await advance(1000);
    expect(a.said().filter((line) => line.startsWith("user"))).toEqual(["user: Hello", "user: From B"]);
  });
});

describe("what another tab has done meanwhile", () => {
  it("is said when the model has been deleted, not that the server is unreachable", async () => {
    const { tab, proposal } = await proposed();
    server.state.deleted = true;

    await tab.state.accept();

    expect(tab.state).toMatchObject({ notDone: "gone", proposal: { proposal } });
  });

  it("is said when trying again what another tab has tried again", async () => {
    const tab = await openTab();
    await (await tab.send("Hello")).cutOff();
    const other = await openTab();
    vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => {});
    void other.state.retry();
    await settle();
    await asked.at(-1)!.finish();

    await tab.state.retry();

    expect(asked).toHaveLength(2);
    expect(tab.state).toMatchObject({ notDone: "replaced", status: "idle" });
    expect(tab.last?.broken).toBeUndefined();
  });

  it.each(["replaced", "settled"])("shows what stands when discarding a proposal that another tab has %s", async (how) => {
    const { tab } = await proposed();
    const other = await openTab();
    vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => {});
    const theirs = how === "replaced" ? proposalOf(addNode(1), addNode(2)) : null;
    if (theirs) {
      const answer = await other.send("Another");
      await answer.propose(theirs);
      await answer.finish();
    } else {
      other.state.discard();
      await settle();
    }

    tab.state.discard();
    await settle();

    expect(tab.state.notDone).toBe("replaced");
    expect(tab.state.proposal?.proposal ?? null).toEqual(theirs);
    expect((await read(modelId))!.proposal?.proposal ?? null).toEqual(theirs);
  });
});

describe("what is typed and not yet sent", () => {
  const key = () => `strata.draft.${modelId}`;

  it("is there again in a chat made anew, as after a reload", async () => {
    const tab = await openTab();
    tab.chat.setState({ draft: "Half a thought" });

    expect((await openTab()).state.draft).toBe("Half a thought");
  });

  it("is kept until the message has gone, and not after", async () => {
    const tab = await openTab();
    tab.chat.setState({ draft: "Hello" });
    const before = asked.length;

    void tab.state.send("Hello", NOTHING);

    expect(tab.state.draft).toBe("");
    expect(localStorage.getItem(key())).toBe("Hello");
    await settle();
    expect(asked.length).toBe(before + 1);
    expect(localStorage.getItem(key())).toBeNull();
    await asked.at(-1)!.finish();
  });

  it("goes with a model that is gone for good", async () => {
    const gone = "strata.draft.30000000-0000-4000-8000-000000000001";
    localStorage.setItem(gone, "Hello");

    await openTab();

    expect(localStorage.getItem(gone)).toBeNull();
  });
});
