// What a turn of the conversation does to it: a message is sent, its answer arrives, ends or breaks off, and something
// becomes of the proposal. Each is a function of the conversation as it is, so that it can be done to the one on screen
// and to the one in storage alike.
import type { Message } from "@strata/agent/client";
import type { Proposal } from "@strata/core";
import type { Aftermath, Broken, Conversation, Kept, OpenProposal } from "./conversations.ts";
import { addNews } from "./news.ts";

export type Change = ((conversation: Conversation) => Conversation) & {
  /** A later change of the same name says all that this one does. */
  replaces?: string;
  /** The id of the turn that this change begins. */
  begins?: string;
  /**
   * It gives back the very conversation it was given when that has moved on from what it was made for. The person is
   * then told, as they asked for it.
   */
  conditional?: boolean;
  /** The message that goes back to the field when the change does not happen and the record does not have it. */
  returns?: { id: string; text: string };
};

/** Does `change` only while this turn is the running one: another tab may have ended it, or begun its own. */
const during =
  (turnId: string, change: Change): Change =>
  (conversation) =>
    conversation.turn?.id === turnId && conversation.turn.running ? change(conversation) : conversation;

const roleOf = (entry: Kept | undefined) => (entry?.raw as { role?: string } | undefined)?.role;
export const idOf = (entry: Kept | undefined) => (entry?.raw as { id?: string } | undefined)?.id;

/** The id of the message that was asked last, whether or not it has its answer. */
export const lastAsked = (entries: Kept[]) => idOf(entries.findLast((entry) => roleOf(entry) === "user"));

const withLast = (entries: Kept[], change: (last: Kept) => Kept): Kept[] =>
  entries.length === 0 ? entries : [...entries.slice(0, -1), change(entries.at(-1)!)];

/** A turn that asks for the proposal again: it takes the one that stood out of the way, as a clearing answer does. */
const anewTurn = (id: string, before: OpenProposal | null) => ({ id, before, changed: true, anew: true, running: true });

/**
 * A new message of the person's, which takes the first `told` pieces of news with it. It was written after the message
 * with the id `after`, and does not begin once anything else has been said, or while another turn runs.
 *
 * @param anew It asks for the proposal again, without the one that is open.
 */
export const begin = (message: Kept, told: number, turnId: string, after?: string, anew = false): Change =>
  Object.assign(
    (conversation: Conversation): Conversation => {
      if (conversation.turn?.running || idOf(conversation.entries.at(-1)) !== after) return conversation;
      return {
        ...conversation,
        entries: [...conversation.entries, message],
        news: conversation.news.slice(told),
        ...(anew && { proposal: null }),
        turn: anew
          ? anewTurn(turnId, conversation.proposal)
          : { id: turnId, before: conversation.proposal, changed: false, running: true },
      };
    },
    { begins: turnId, conditional: true },
  );

/**
 * The broken answer goes, and what it did to the proposal, to be asked for once more. What became of things after it is
 * kept. Once the proposal has been accepted or discarded there is no turn, and it stays as it is.
 */
export const again = (startedAt: number, turnId: string, messageId: string): Change =>
  Object.assign(
    (conversation: Conversation): Conversation => {
      const { turn, proposal, entries } = conversation;
      if (turn?.running || lastAsked(entries) !== messageId) return conversation;
      const answer = roleOf(entries.at(-1)) === "assistant" ? entries.at(-1) : undefined;
      const before = turn?.changed ? turn.before : proposal;
      return {
        ...conversation,
        entries: withLast(answer ? entries.slice(0, -1) : entries, (message) => {
          const events = [...(message.events ?? []), ...(answer?.events ?? [])];
          return { raw: message.raw, startedAt, ...(events.length > 0 && { events }) };
        }),
        proposal: turn?.anew ? null : before,
        // Nothing of the broken answer is left to speak of.
        news: conversation.news.filter((each) => each !== "broken"),
        turn: turn?.anew ? anewTurn(turnId, before) : { id: turnId, before, changed: false, running: true },
      };
    },
    { begins: turnId, conditional: true },
  );

/** The answer as far as it has come. */
export const answered = (turnId: string, message: Message, startedAt: number): Change =>
  Object.assign(
    during(turnId, (conversation) => ({
      ...conversation,
      entries:
        idOf(conversation.entries.at(-1)) === message.id
          ? withLast(conversation.entries, (entry) => ({ ...entry, raw: message.raw }))
          : [...conversation.entries, { raw: message.raw, startedAt }],
    })),
    { replaces: `answer:${turnId}` },
  );

export const proposed = (turnId: string, open: OpenProposal | null): Change =>
  Object.assign(
    during(turnId, (conversation) => ({ ...conversation, proposal: open, turn: { ...conversation.turn!, changed: true } })),
    { replaces: `proposal:${turnId}` },
  );

const withoutTurn = (conversation: Conversation): Conversation => {
  const rest = { ...conversation };
  delete rest.turn;
  return rest;
};

export const finished = (turnId: string, endedAt: number): Change =>
  during(turnId, (conversation) => ({
    ...withoutTurn(conversation),
    entries: withLast(conversation.entries, (last) => ({ ...last, endedAt })),
  }));

/**
 * An answer that ends in any other way. What it had proposed stays, marked unfinished. A proposal it cleared, with
 * nothing new in its place, comes back as it was. The assistant is told, as what it was told of its calls may not be
 * what became of the proposal.
 */
export const brokeOff = (turnId: string, broken: Broken, endedAt?: number): Change =>
  during(turnId, (conversation) => {
    const { turn, proposal } = conversation;
    const { before, changed } = turn!;
    return {
      ...conversation,
      entries: withLast(conversation.entries, (last) => ({ ...last, broken, ...(endedAt !== undefined && { endedAt }) })),
      proposal: !changed ? proposal : proposal ? { ...proposal, unfinished: true } : before,
      news: changed && (proposal ?? before) !== null ? addNews(conversation.news, "broken") : conversation.news,
      turn: { ...turn!, running: false },
    };
  });

/**
 * Whether the record of the conversation has moved on from a turn that this tab still takes to be its own: another tab
 * found its lease run out, and ended the turn or began something else.
 */
export function takenOver(stored: Conversation, own: { conversation: string; message: string; turn: string }): boolean {
  if (stored.id !== own.conversation) return true;
  // Without its message the record has yet to hear of this turn.
  if (!stored.entries.some((entry) => idOf(entry) === own.message)) return false;
  return !(stored.turn?.id === own.turn && stored.turn.running);
}

/**
 * Something became of a proposal of the conversation with this id: nothing, in another conversation by now. It is kept
 * after the last message, and the assistant is told with the next, but not of what was never made.
 */
export const aftermath =
  (id: string, event: Aftermath): Change =>
  (conversation) => {
    if (conversation.id !== id) return conversation;
    return {
      ...conversation,
      entries: withLast(conversation.entries, (last) => ({ ...last, events: [...(last.events ?? []), event] })),
      news: event.what === "not-made" ? conversation.news : addNews(conversation.news, event.what),
    };
  };

/**
 * This proposal is accepted or discarded, and with that over. Another that has taken its place meanwhile stays, and a
 * running answer goes on, with this one no longer there to bring back.
 */
export const settled =
  (id: string, what: "accepted" | "discarded", of: Proposal): Change =>
  (conversation) => {
    if (conversation.id !== id) return conversation;
    const next = aftermath(id, { what })(conversation);
    if (JSON.stringify(conversation.proposal?.proposal) !== JSON.stringify(of)) return next;
    if (!next.turn?.running) return { ...withoutTurn(next), proposal: null };
    return { ...next, proposal: null, turn: { ...next.turn, before: null, changed: false } };
  };
