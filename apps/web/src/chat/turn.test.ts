import { userMessage } from "@strata/agent/client";
import { describe, expect, it } from "vitest";
import { emptyConversation } from "./conversations.ts";
import type { Conversation, OpenProposal } from "./conversations.ts";
import * as turn from "./turn.ts";

const open = (name: string): OpenProposal => ({
  proposal: { operations: [{ op: "updateModel", set: { name } }], baseline: { fields: {}, removed: {} } },
  unfinished: false,
});
const person = (id: string) => ({ raw: userMessage(id, "Hello").raw, startedAt: 1 });
const answer = (id: string) => ({ ...userMessage(id, "Yes."), role: "assistant" as const, raw: { id, role: "assistant", parts: [] } });

/** One message sent in turn "t", with a proposal standing before it. */
const asked = (): Conversation => turn.begin(person("u1"), 0, "t")({ ...emptyConversation(), proposal: open("Before") });

describe("what another turn than the running one does", () => {
  it.each([
    ["an answer", turn.answered("old", answer("a9"), 1)],
    ["a proposal", turn.proposed("old", open("Old"))],
    ["an end", turn.finished("old", 2)],
    ["a break", turn.brokeOff("old", "stopped", 2)],
  ])("is nothing: %s", (_, change) => {
    const conversation = asked();

    expect(change(conversation)).toEqual(conversation);
  });

  it("is nothing once the turn is over", () => {
    const over = turn.brokeOff("t", "cut-off")(asked());

    expect(turn.answered("t", answer("a1"), 1)(over)).toBe(over);
    expect(turn.proposed("t", null)(over)).toBe(over);
    expect(turn.finished("t", 2)(over)).toBe(over);
    expect(turn.brokeOff("t", "stopped")(over)).toBe(over);
  });
});

describe("a turn taken over", () => {
  const mine = () => ({ conversation: asked().id, message: "u1", turn: "t" });

  it("is one that the record has ended, replaced or forgotten", () => {
    const conversation = asked();
    const own = { conversation: conversation.id, message: "u1", turn: "t" };

    expect(turn.takenOver(conversation, own)).toBe(false);
    expect(turn.takenOver(turn.brokeOff("t", "cut-off")(conversation), own)).toBe(true);
    expect(turn.takenOver(turn.again(5, "u", "u1")(turn.brokeOff("t", "cut-off")(conversation)), own)).toBe(true);
    expect(turn.takenOver(emptyConversation(), own)).toBe(true);
  });

  it("is not one whose message is still to be written", () => {
    const own = mine();

    expect(turn.takenOver({ ...emptyConversation(), id: own.conversation }, own)).toBe(false);
  });
});

describe("trying again", () => {
  it("keeps what became of things after the broken answer, on the person's message", () => {
    let conversation = turn.answered("t", answer("a1"), 1)(asked());
    conversation = turn.brokeOff("t", "cut-off", 2)(conversation);
    conversation = turn.aftermath(conversation.id, { what: "accepted" })(conversation);

    const next = turn.again(9, "u", "u1")(conversation);

    expect(next.entries).toEqual([{ raw: person("u1").raw, startedAt: 9, events: [{ what: "accepted" }] }]);
  });
});

describe("settling a proposal", () => {
  it("clears the one that was settled, and no other", () => {
    const conversation = turn.finished("t", 2)(asked());
    const other = { ...conversation, proposal: open("Another") };

    expect(turn.settled(conversation.id, "accepted", open("Before").proposal)(conversation).proposal).toBeNull();
    const kept = turn.settled(conversation.id, "accepted", open("Before").proposal)(other);
    expect(kept.proposal).toEqual(open("Another"));
    // It was made all the same.
    expect(kept.entries.at(-1)!.events).toEqual([{ what: "accepted" }]);
  });

  it("leaves a running turn running, which has no such proposal to bring back", () => {
    const conversation = asked();

    const next = turn.settled(conversation.id, "accepted", open("Before").proposal)(conversation);

    expect(next.turn).toEqual({ id: "t", before: null, changed: false, running: true });
  });
});

describe("beginning a turn on a record that has moved on", () => {
  it("does not start over a running turn", () => {
    const running = asked();

    expect(turn.begin(person("u2"), 0, "u", "u1")(running)).toBe(running);
    expect(turn.again(9, "u", "u1")(running)).toBe(running);
  });

  it("does not start after another message than it was made after", () => {
    const over = turn.finished("t", 2)(asked());

    expect(turn.begin(person("u2"), 0, "u")(over)).toBe(over);
    expect(turn.begin(person("u2"), 0, "u", "u1")(over).entries).toHaveLength(2);
  });

  it("does not try again a message that is no longer the last asked", () => {
    const over = turn.brokeOff("t", "cut-off")(asked());
    const next = turn.finished("v", 3)(turn.begin(person("u2"), 0, "v", "u1")(over));

    expect(turn.again(9, "u", "u1")(next)).toBe(next);
  });
});
