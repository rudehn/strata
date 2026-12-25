// The state of the chat about one model: the conversation, the open proposal, and what is being done with them. A chat
// outlives its page, so that an answer goes on while the person is elsewhere in the app. Its proposal changes nothing in
// the model until it is accepted.
import { AnswerFailed, readAnswer, restore, userMessage } from "@strata/agent/client";
import type { Message } from "@strata/agent/client";
import { isMade, sameStakes, standingOf } from "@strata/core";
import type { Graph } from "@strata/core";
import type { ChatNote, ProposalUpdate } from "@strata/core";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import { api } from "../api/client.ts";
import { showProposal } from "../editor/proposals.ts";
import type { EditorStore } from "../editor/store.ts";
import { randomId } from "../lib/randomId.ts";
import * as conversations from "./conversations.ts";
import * as drafts from "./drafts.ts";
import type { Broken, Conversation, Hold, Kept, OpenProposal } from "./conversations.ts";
import { addNews, noteFor } from "./news.ts";
import * as turn from "./turn.ts";
import type { Change } from "./turn.ts";

export type { Aftermath, Broken } from "./conversations.ts";

export interface Said extends Omit<Kept, "raw"> {
  message: Message;
}

/**
 * Why what was last asked for was not done. A message held back: edits cannot be saved for now ("held"), or one was lost
 * ("lost"), or another tab is busy ("elsewhere", also for accepting and starting anew). A proposal not accepted: the
 * model could not be read ("unreachable"), has changed what it sets ("changed"), has changed once more what was to be
 * accepted anyway ("again") or no longer takes it ("broken"), or
 * another tab has meanwhile put another in its place or settled it ("replaced", also for discarding and trying again),
 * or the model has been deleted ("gone").
 */
export type NotDone =
  | "held"
  | "lost"
  | "elsewhere"
  | "unreachable"
  | "changed"
  | "again"
  | "broken"
  | "replaced"
  | "gone";

export interface ChatState {
  /** Cleared by the next action. A server's refusal of an accepted change is in the messages' events. */
  notDone: NotDone | null;
  messages: Said[];
  /** null also while accepting, once the change is on the screen. */
  proposal: OpenProposal | null;
  /** "elsewhere" when another tab is busy with it. */
  status: "idle" | "sending" | "answering" | "accepting" | "elsewhere";
  /** The text in the field, which the field writes here. */
  draft: string;
  /** The conversation will not survive a reload. */
  notKept: boolean;
  send(text: string, note: Omit<ChatNote, "news">): Promise<void>;
  stop(): void;
  retry(): Promise<void>;
  goOn(): Promise<void>;
  /** Drops the open proposal and asks for it once more. It stays when the message does not go. */
  askAgain(note: Omit<ChatNote, "news">): Promise<void>;
  /**
   * @param anyway The model as it was shown, to accept although it had changed. It does so only while what the
   * proposal overwrites and removes is still as it was there.
   */
  accept(anyway?: Graph): Promise<void>;
  discard(): void;
  startAnew(): void;
}

// How often at most an answer is written to storage while it arrives, in milliseconds.
const WRITE_EVERY = 500;
// What something between says when Strata does not answer it.
const GATEWAY = [502, 503, 504];
class NoServer extends Error {}
const CHANNEL = "strata.chat";
const messages = new WeakMap<object, Message>();

function said({ raw, ...entry }: Kept): Said {
  let message = messages.get(raw as object);
  if (!message) messages.set(raw as object, (message = restore(raw)));
  return { ...entry, message };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The conversations of models that are gone for good go with them. Those in the trash may come back. */
async function forgetGone(current: string): Promise<void> {
  const missing = async (ids: string[]) => {
    if (ids.length === 0) return ids;
    const [models, trash] = await Promise.all([api.listModels(), api.listTrash()]);
    const there = new Set([...models, ...trash].map(({ id }) => id));
    return ids.filter((id) => !there.has(id));
  };
  const kept = new Set([...(await conversations.modelIds()), ...drafts.modelIds()]);
  const others = [...kept].filter((id) => id !== current);
  // A second look, as one that is moved to the trash or out of it between the two lists is in neither.
  const gone = await missing(await missing(others));
  await Promise.all(
    gone.map((id) => {
      drafts.write(id, "");
      return conversations.remove(id);
    }),
  );
}

/** A chat of its own for a model. openChat gives the tab's. */
export function createChat(modelId: string, editor: EditorStore) {
  const owner = randomId();
  const channel = new BroadcastChannel(CHANNEL);
  let current = editor;
  let conversation = conversations.emptyConversation();
  /** What this chat is doing. */
  let doing: "idle" | "sending" | "answering" | "accepting" = "idle";
  let elsewhere = false;
  let waiting = false;
  /** The change of an accepted proposal is on the screen, and the server has yet to say. */
  let applied = false;
  /** How the messages will be once what was just asked for is under way. */
  let preview: Change | undefined;
  /** Gives up the answer being asked for or read. */
  let stopping: AbortController | undefined;
  /** Writes what has arrived of an answer and is not yet written. */
  let flush = () => {};
  // Storage is written and read in turn. What could not be written stays in line, and is done to what is there then.
  let queue = Promise.resolve();
  let writes = 0;
  let unwritten: Change[] = [];
  /** The conversation before the first of them, for a storage that has none. */
  let unwrittenBase: Conversation | undefined;
  let notKept = false;
  /** What is stored has been read, so that what there is can be said. */
  let loaded = false;
  /** The turn whose answer this tab is asking for or reading. */
  let answering: { conversation: string; message: string; turn: string; stop: AbortController } | undefined;
  /** A message from the field that is on its way, and not yet part of the conversation. */
  let leaving: string | null = null;

  /** Keeps what is typed and has not gone, so that a reload does not lose it. */
  function keepDraft(): void {
    drafts.write(modelId, [leaving, store.getState().draft].filter(Boolean).join("\n\n"));
  }

  const announce = () => channel.postMessage(modelId);

  function publish(): void {
    const shown = preview ? preview(conversation) : conversation;
    store.setState({
      messages: shown.entries.map(said),
      proposal: applied ? null : conversation.proposal,
      status: doing !== "idle" ? doing : elsewhere ? "elsewhere" : "idle",
      notKept,
    });
    // Nothing is said before what is kept has been read: a reload would take it to mean that there is none.
    const open = conversation.proposal?.proposal ?? null;
    if (loaded) showProposal(modelId, applied ? null : open, open !== null);
  }

  /** Does these to a record, and tells which of them found that it had moved on. */
  function replay(changes: Change[], to: Conversation) {
    const refused: Change[] = [];
    for (const change of changes) {
      const next = change(to);
      if (change.conditional && next === to) refused.push(change);
      to = next;
    }
    return { to, refused };
  }

  /** Gives up what the record, `to`, has no room for any more, losing none of the person's text. */
  function drop(refused: Change[], to: Conversation): void {
    if (refused.length === 0) return;
    unwritten = unwritten.filter((change) => !refused.includes(change));
    const texts = refused.flatMap(({ returns }) =>
      returns && !to.entries.some((entry) => turn.idOf(entry) === returns.id) ? [returns.text] : [],
    );
    if (texts.length > 0) giveBack(texts.join("\n\n"));
    refuse(refused.some(({ begins }) => begins) ? "elsewhere" : "replaced");
    const own = answering;
    if (own && refused.some(({ begins }) => begins === own.turn)) {
      own.stop.abort();
      answering = undefined;
    }
  }

  /** Puts text back into the field, before what has been typed meanwhile, so that neither is lost. */
  function giveBack(text: string): void {
    const typed = store.getState().draft;
    store.setState({ draft: typed === "" ? text : `${text}\n\n${typed}` });
  }

  /** Whether the record shows that another tab has taken this turn over. */
  const lost = (own: NonNullable<typeof answering>, stored: Conversation) =>
    !unwritten.some((change) => change.begins === own.turn) && turn.takenOver(stored, own);

  /** Stops an answer that is no longer this tab's to read, and takes in what is there instead. */
  function giveUp(own: NonNullable<typeof answering>): void {
    own.stop.abort();
    if (answering === own) answering = undefined;
    void reload();
  }

  /** Writes a change that is already made to the conversation on screen, which `before` was. */
  function write(change: Change, before: Conversation): Promise<void> {
    writes += 1;
    const at = change.replaces ? unwritten.findIndex(({ replaces }) => replaces === change.replaces) : -1;
    if (at < 0) unwritten.push(change);
    else unwritten[at] = change;
    unwrittenBase ??= before;
    const own = answering;
    queue = queue.then(async () => {
      const changes = [...unwritten];
      if (changes.length === 0) return;
      let takenOver = false;
      let done: ReturnType<typeof replay> | undefined;
      try {
        await conversations.update(modelId, (stored) => {
          takenOver = !!own && !!stored && lost(own, stored);
          done = replay(changes, stored ?? unwrittenBase!);
          return done.to;
        });
        unwritten = unwritten.filter((each) => !changes.includes(each));
        if (unwritten.length === 0) unwrittenBase = undefined;
        notKept = false;
        announce();
        drop(done!.refused, done!.to);
        // What is on screen had it done: the record says otherwise.
        if (done!.refused.length > 0) void reload();
      } catch {
        notKept = true;
      }
      if (takenOver) giveUp(own!);
      publish();
    });
    return queue;
  }

  function apply(change: Change): void {
    conversation = change(conversation);
    loaded = true;
    publish();
  }

  function keep(change: Change): Promise<void> {
    const before = conversation;
    apply(change);
    return write(change, before);
  }

  /** Takes in the stored conversation, with what has yet to be written to it. */
  async function reload(): Promise<void> {
    const at = writes;
    await queue;
    try {
      const stored = await conversations.read(modelId);
      if (stored && at === writes) {
        const { to: next, refused } = replay(unwritten, stored);
        drop(refused, next);
        // The same proposal stays the same object, so that nothing draws it again.
        if (same(next.proposal, conversation.proposal)) next.proposal = conversation.proposal;
        conversation = next;
      }
      loaded = at === writes || loaded;
    } catch {
      notKept = true;
      loaded = true;
    }
    publish();
  }

  function waitForOthers(): void {
    elsewhere = true;
    publish();
    if (waiting) return;
    waiting = true;
    void conversations.freed(modelId, owner).then(() => {
      waiting = false;
      return lookSoon();
    });
  }

  /** Marks the answer of a turn that nobody is reading any more. To be called only while holding the conversation. */
  async function recover(): Promise<void> {
    if (conversation.turn?.running) await keep(turn.brokeOff(conversation.turn.id, "cut-off"));
  }

  /** Sees what another tab has done, and marks an answer that nobody is reading any more as cut off. */
  async function look(): Promise<void> {
    const own = answering;
    if (own) {
      const stored = await conversations.read(modelId).catch(() => undefined);
      if (answering === own && stored && lost(own, stored)) giveUp(own);
    }
    if (doing !== "idle") return;
    await reload();
    if (doing !== "idle") return;
    if (await conversations.isHeld(modelId, owner)) return waitForOthers();
    elsewhere = false;
    publish();
    if (!conversation.turn?.running) return;
    const hold = await conversations.claim(modelId, owner);
    if (!hold) return waitForOthers();
    try {
      await reload();
      await recover();
    } finally {
      await hold.release();
      announce();
    }
  }

  // One look at a time, and none under way once something is sent or accepted.
  let looked = Promise.resolve();
  const lookSoon = () => (looked = looked.then(look).catch(reportError));

  // Only tidying: it can fail, and nobody waits for it.
  void lookSoon().then(() => forgetGone(modelId).catch(() => {}));

  channel.onmessage = ({ data }) => {
    if (data === modelId) void lookSoon();
  };

  const refuse = (notDone: NotDone) => store.setState({ notDone });

  function heldElsewhere(): void {
    refuse("elsewhere");
    waitForOthers();
  }

  /** Does `work` as the only one, in any tab, to send or accept. */
  async function alone(as: "sending" | "accepting", work: (hold: Hold) => Promise<void>): Promise<void> {
    doing = as;
    publish();
    let hold: Hold | null = null;
    try {
      await looked;
      hold = await conversations.claim(modelId, owner);
      if (!hold) return heldElsewhere();
      elsewhere = false;
      announce();
      await reload();
      // Holding it, nobody else can be reading an answer.
      await recover();
      await work(hold);
    } finally {
      await queue;
      await hold?.release();
      doing = "idle";
      preview = undefined;
      applied = false;
      publish();
      if (hold) {
        announce();
        // For what other tabs noted meanwhile, such as an undo.
        void lookSoon();
      }
    }
  }

  /**
   * Waits for every edit to be saved, so that both sides see the same model. The wait starts with the call, which also
   * sees what becomes of an edit that is waiting now; calling what it gives finishes it.
   */
  function saving(signal: AbortSignal) {
    const first = current.settled();
    const gaveUp = new Promise<"stopped">((resolve) => signal.addEventListener("abort", () => resolve("stopped")));
    const outcomeOf = async (settled: typeof first) => {
      const outcome = await Promise.race([settled, gaveUp]);
      return signal.aborted ? "stopped" : outcome;
    };
    return async () => {
      const outcome = await outcomeOf(first);
      // Again at the end, for what was edited meanwhile.
      return outcome === "saved" ? outcomeOf(current.settled()) : outcome;
    };
  }

  /** Begins a turn with `change`, which adds or renews the message to be answered, and takes its answer in. */
  async function ask(turnId: string, change: Change, stop: AbortController, hold: Hold, gone?: () => void): Promise<void> {
    const message = (change(conversation).entries.at(-1)!.raw as { id: string }).id;
    const own = (answering = { conversation: conversation.id, message, turn: turnId, stop });
    await keep(change);
    gone?.();
    // Stopped while it was being written: stop() has marked it.
    if (!stop.signal.aborted) await answer(own, hold);
    if (answering === own) answering = undefined;
  }

  /** Asks for the answer to the last message, and takes it in as it arrives. */
  async function answer(own: NonNullable<typeof answering>, hold: Hold): Promise<void> {
    const { signal } = own.stop;
    const startedAt = conversation.entries.at(-1)!.startedAt!;
    const request = {
      messages: conversation.entries.map(({ raw }) => raw),
      proposal: conversation.proposal?.proposal ?? null,
    };
    let arrivals: { from: Conversation; changes: Change[] } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!arrivals) return;
      const { from, changes } = arrivals;
      arrivals = undefined;
      for (const change of changes) void write(change, from);
    };
    const arrived = (change: Change) => {
      if (signal.aborted) return;
      // Something arriving shows that this tab is at work, also one whose timers have not run for a while.
      hold.renew();
      arrivals ??= { from: conversation, changes: [] };
      arrivals.changes.push(change);
      apply(change);
      timer ??= setTimeout(flush, WRITE_EVERY);
    };
    const extra = (name: string, data: unknown) => {
      if (name !== "proposal" || signal.aborted) return;
      const { proposal, revision } = data as ProposalUpdate;
      // It was made against a model that this tab has not read yet.
      if (revision > current.getState().revision) void current.getState().refresh();
      arrived(turn.proposed(own.turn, proposal && { proposal, unfinished: false }));
    };

    let failed: Broken | undefined;
    try {
      // Strata itself, and not the language model, which a failure that it sends is about.
      const response = await api.chat(modelId, request, signal).catch(() => null);
      if (!response || GATEWAY.includes(response.status)) throw new NoServer();
      doing = "answering";
      publish();
      for await (const message of readAnswer(response, extra)) {
        // One with nothing in it yet is nothing to show, or to keep.
        if (message.parts.length > 0 || message.tokens) arrived(turn.answered(own.turn, message, startedAt));
      }
    } catch (error) {
      if (error instanceof NoServer) {
        failed = "no-server";
      } else if (error instanceof AnswerFailed) {
        failed = error.failure.code === "cut-off" ? "cut-off" : error.failure;
      } else {
        reportError(error);
        failed = { kind: "failed" };
      }
    }
    flush();
    // One that was stopped has been marked already, and one taken over is no longer this tab's to mark.
    if (signal.aborted) return;
    await keep(failed ? turn.brokeOff(own.turn, failed, Date.now()) : turn.finished(own.turn, Date.now()));
  }

  /**
   * @param fromField whether the text goes back into the field when the message does not go.
   * @param anew The open proposal to ask for again, without it.
   */
  async function send(
    text: string,
    note: Omit<ChatNote, "news">,
    fromField: boolean,
    anew?: OpenProposal,
  ): Promise<void> {
    if (store.getState().status !== "idle" || text.trim() === "") return;
    const id = randomId();
    const startedAt = Date.now();
    const stop = (stopping = new AbortController());
    const pending = { raw: userMessage(id, text).raw, startedAt };
    preview = (now) => ({ ...now, entries: [...now.entries, pending] });
    const saved = saving(stop.signal);
    let went = false;
    if (fromField) leaving = text;
    store.setState({ notDone: null, ...(fromField && { draft: "" }) });
    /** The message is part of the conversation now, or back in the field. */
    const arrived = () => {
      if (!fromField) return;
      leaving = null;
      keepDraft();
    };
    try {
      await alone("sending", async (hold) => {
        const outcome = await saved();
        if (outcome !== "saved") return void (outcome !== "stopped" && refuse(outcome));
        // The wait may have been long enough for the lease to run out, and another to have taken it.
        if (!(await hold.isOwn())) return refuse("elsewhere");
        if (stop.signal.aborted) return;
        const { news, entries, proposal } = conversation;
        // Accepted, discarded or changed in another tab since it was looked at.
        if (anew && !same(proposal?.proposal, anew.proposal)) return refuse("replaced");
        const { raw } = userMessage(id, text, noteFor(note, anew ? addNews(news, "discarded") : news));
        const turnId = randomId();
        went = true;
        preview = undefined;
        const change = turn.begin({ raw, startedAt }, news.length, turnId, turn.idOf(entries.at(-1)), !!anew);
        if (fromField) change.returns = { id, text };
        await ask(turnId, change, stop, hold, arrived);
      });
    } finally {
      if (!went && fromField) {
        leaving = null;
        giveBack(text);
      }
      arrived();
    }
  }

  const store: StoreApi<ChatState> = createStore<ChatState>()(() => ({
    messages: [],
    proposal: null,
    status: "idle",
    draft: drafts.read(modelId),
    notDone: null,
    notKept: false,

    send: (text, note) => send(text, note, true),

    stop() {
      if (!stopping || stopping.signal.aborted || (doing !== "sending" && doing !== "answering")) return;
      stopping.abort();
      // Until the message has begun there is nothing to mark, and it stays in the field.
      if (preview || !answering) return;
      flush();
      void keep(turn.brokeOff(answering.turn, "stopped", Date.now()));
      answering = undefined;
    },

    async retry() {
      if (store.getState().status !== "idle" || !conversation.entries.at(-1)?.broken) return;
      const stop = (stopping = new AbortController());
      const startedAt = Date.now();
      const turnId = randomId();
      const messageId = turn.lastAsked(conversation.entries)!;
      // Shown at once as it will be, though nothing is given up until it can be asked for.
      preview = turn.again(startedAt, turnId, messageId);
      const saved = saving(stop.signal);
      store.setState({ notDone: null });
      await alone("sending", async (hold) => {
        const stillBroken = () =>
          !!conversation.entries.at(-1)?.broken && turn.lastAsked(conversation.entries) === messageId;
        // Another tab has tried again, or gone on to something else.
        if (!stillBroken()) return refuse("replaced");
        const outcome = await saved();
        if (outcome !== "saved") return void (outcome !== "stopped" && refuse(outcome));
        if (!(await hold.isOwn())) return refuse("elsewhere");
        if (stop.signal.aborted) return;
        preview = undefined;
        await ask(turnId, turn.again(startedAt, turnId, messageId), stop, hold);
      });
    },

    async goOn() {
      const entries = conversation.entries.map(said);
      if (!entries.at(-1)?.message.atLimit) return;
      const asked = entries.findLast(({ message }) => message.role === "user")!.message.raw as {
        parts: { type: string; data?: ChatNote }[];
      };
      const note = asked.parts.find((part) => part.type === "data-note")?.data;
      // As a message of the person's own, about what the last one was about.
      await send("Go on.", note ?? { layer: null, selected: [], more: 0 }, false);
    },

    async askAgain(note) {
      const open = conversation.proposal;
      if (open) await send("Propose that again, for the model as it is now.", note, false, open);
    },

    async accept(anyway) {
      const seen = conversation.proposal;
      if (store.getState().status !== "idle" || !seen) return;
      store.setState({ notDone: null });
      await alone("accepting", async () => {
        const open = conversation.proposal;
        // Accepted, discarded or changed in another tab since it was looked at.
        if (!open || !same(open.proposal, seen.proposal)) return refuse("replaced");
        const { id } = conversation;
        // Someone else may have changed the model, and without reading it there is no telling.
        if (!(await current.getState().refresh())) {
          return refuse(current.getState().gone ? "gone" : "unreachable");
        }
        // Cut short between the saving and the noting, as by a reload, it is only still to be noted.
        if (isMade(current.getState().graph, open.proposal)) {
          return void (await keep(turn.settled(id, "accepted", open.proposal)));
        }
        const standing = standingOf(current.getState().graph, open.proposal);
        if (standing.state === "broken") return refuse("broken");
        // Anyway is for what was shown, and no more.
        const agreed = anyway && sameStakes(anyway, current.getState().graph, open.proposal);
        if (standing.state === "changed" && !agreed) return refuse(anyway ? "again" : "changed");
        const refusal = await new Promise<Error | { message: string } | null>((done) => {
          const error = current.getState().edit("Accept proposal", standing.operations, undefined, {
            author: "Assistant",
            followed: (what) => void keep(turn.aftermath(id, { what })),
            done,
          });
          if (error) return done(error);
          applied = true;
          publish();
        });
        applied = false;
        await keep(
          refusal
            ? turn.aftermath(id, { what: "not-made", reason: refusal.message })
            : turn.settled(id, "accepted", open.proposal),
        );
      });
    },

    discard() {
      const seen = conversation.proposal;
      if (store.getState().status !== "idle" || !seen) return;
      store.setState({ notDone: null });
      const discarded = turn.settled(conversation.id, "discarded", seen.proposal);
      // Another tab may have put another in its place, or settled it, unheard of here.
      const change: Change = (now) => (same(now.proposal?.proposal, seen.proposal) ? discarded(now) : now);
      change.conditional = true;
      void keep(change);
    },

    startAnew() {
      if (store.getState().status !== "idle") return;
      store.setState({ notDone: null });
      const fresh = conversations.emptyConversation();
      // Holding it, as another tab may just have begun an answer. A message sent after this waits for it.
      looked = looked
        .then(async () => {
          const hold = await conversations.claim(modelId, owner);
          if (!hold) return heldElsewhere();
          try {
            await keep(({ lease }) => ({ ...fresh, lease }));
          } finally {
            await hold.release();
            announce();
          }
        })
        .catch(reportError);
    },
  }));

  store.subscribe((now, last) => {
    if (now.draft !== last.draft) keepDraft();
  });

  return {
    store,
    /** The editor the model has now: an idle one is let go, and made anew. */
    use(next: EditorStore) {
      current = next;
    },
  };
}

const chats = new Map<string, ReturnType<typeof createChat>>();

export function openChat(modelId: string, editor: EditorStore): StoreApi<ChatState> {
  // The address may spell it in capitals.
  const id = modelId.toLowerCase();
  let chat = chats.get(id);
  if (!chat) chats.set(id, (chat = createChat(id, editor)));
  else chat.use(editor);
  return chat.store;
}
