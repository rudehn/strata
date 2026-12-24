// What a turn of the conversation does to it: a message is sent, its answer arrives, ends or breaks off, and something
// becomes of the proposal. Each is a function of the conversation as it is, so that it can be done to the one on screen
// and to the one in storage alike.
import type { Message } from "@strata/agent/client";
import type { Aftermath, Broken, Conversation, Kept, OpenProposal } from "./conversations.ts";
import { addNews } from "./news.ts";

export type Change = (conversation: Conversation) => Conversation;

const roleOf = (entry: Kept | undefined) => (entry?.raw as { role?: string } | undefined)?.role;
const idOf = (entry: Kept | undefined) => (entry?.raw as { id?: string } | undefined)?.id;

const withLast = (entries: Kept[], change: (last: Kept) => Kept): Kept[] =>
  entries.length === 0 ? entries : [...entries.slice(0, -1), change(entries.at(-1)!)];

/** A new message of the person's, which takes the first `told` pieces of news with it. */
export const begin =
  (message: Kept, told: number): Change =>
  (conversation) => ({
    ...conversation,
    entries: [...conversation.entries, message],
    news: conversation.news.slice(told),
    turn: { before: conversation.proposal, changed: false, running: true },
  });

/**
 * The broken answer goes, and what it did to the proposal, to be asked for once more. Once something else has become of
 * the proposal there is no turn, and it stays as it is.
 */
export const again =
  (startedAt: number): Change =>
  (conversation) => {
    const { turn, proposal } = conversation;
    const asked = roleOf(conversation.entries.at(-1)) === "assistant" ? conversation.entries.slice(0, -1) : conversation.entries;
    const before = turn?.changed ? turn.before : proposal;
    return {
      ...conversation,
      entries: withLast(asked, ({ raw, events }) => ({ raw, startedAt, ...(events && { events }) })),
      proposal: before,
      // Nothing of the broken answer is left to speak of.
      news: conversation.news.filter((each) => each !== "broken"),
      turn: { before, changed: false, running: true },
    };
  };

/** The answer as far as it has come. */
export const answered =
  (message: Message, startedAt: number): Change =>
  (conversation) => {
    const last = conversation.entries.at(-1);
    return {
      ...conversation,
      entries:
        idOf(last) === message.id
          ? withLast(conversation.entries, (entry) => ({ ...entry, raw: message.raw }))
          : [...conversation.entries, { raw: message.raw, startedAt }],
    };
  };

export const proposed =
  (open: OpenProposal | null): Change =>
  (conversation) => ({
    ...conversation,
    proposal: open,
    turn: conversation.turn && { ...conversation.turn, changed: true },
  });

const withoutTurn = (conversation: Conversation): Conversation => {
  const rest = { ...conversation };
  delete rest.turn;
  return rest;
};

export const finished =
  (endedAt: number): Change =>
  (conversation) => ({
    ...withoutTurn(conversation),
    entries: withLast(conversation.entries, (last) => ({ ...last, endedAt })),
  });

/**
 * An answer that ends in any other way. What it had proposed stays, marked unfinished. A proposal it cleared, with
 * nothing new in its place, comes back as it was. The assistant is told, as what it was told of its calls may not be
 * what became of the proposal.
 */
export const brokeOff =
  (broken: Broken, endedAt?: number): Change =>
  (conversation) => {
    const { turn, proposal } = conversation;
    if (!turn?.running) return conversation;
    const touched = turn.changed && (proposal ?? turn.before) !== null;
    return {
      ...conversation,
      entries: withLast(conversation.entries, (last) => ({ ...last, broken, ...(endedAt !== undefined && { endedAt }) })),
      proposal: !turn.changed ? proposal : proposal ? { ...proposal, unfinished: true } : turn.before,
      news: touched ? addNews(conversation.news, "broken") : conversation.news,
      turn: { ...turn, running: false },
    };
  };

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

/** The proposal is accepted or discarded, and with that over. */
export const settled =
  (id: string, what: "accepted" | "discarded"): Change =>
  (conversation) => {
    if (conversation.id !== id) return conversation;
    return { ...withoutTurn(aftermath(id, { what })(conversation)), proposal: null };
  };
