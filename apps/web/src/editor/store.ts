import { applyBatch, planReversal } from "@strata/core";
import type { Conflict, Graph, ModelDocument, Operation } from "@strata/core";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import { ApiError, sessionId } from "../api/client.ts";
import type { api } from "../api/client.ts";
import { randomId } from "../lib/randomId.ts";
import { isSent, replay } from "./batch.ts";
import type { Batch } from "./batch.ts";
import { fits } from "./batchSize.ts";
import { checkEdit, tooMuchTo } from "./checkEdit.ts";
import type { EditError } from "./checkEdit.ts";
import { showChanged } from "./hiddenTypes.ts";
import { keepIdentity, pruned } from "./graph.ts";
import { createHistory, effectsOf } from "./history.ts";
import type { Followed, Part, Stack } from "./history.ts";
import { isDeleted } from "./lostMessage.ts";
import { createLostReport } from "./lostReport.ts";
import { createSaver, retryDelay } from "./saver.ts";
import type { SaveState, Settled } from "./saver.ts";
import { createServerCopy } from "./serverCopy.ts";

export type { EditError, SaveState, Settled };

export interface EditOptions {
  /** Who the change is recorded as, "You" when absent. Undoing it is recorded as "You" all the same. */
  author?: "Assistant";
  /** Told each time the server has saved an undo or a redo of this edit. */
  followed?: Followed;
  /** Told once the server has the edit, with null, or has refused it, with why. */
  done?: (refusal: Error | null) => void;
}

/** @param ofATry Whether it is only about what was just asked for, and so is of no use once something else is. */
export type Notify = (message: string, ofATry?: boolean) => void;
export type EditorApi = Pick<typeof api, "getModel" | "changeModel">;

export interface Selection {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

export interface EditorState {
  /** The model as the server has it, with every edit of this tab's that it has yet to confirm. */
  graph: Graph;
  revision: number;
  saveState: SaveState;
  canUndo: boolean;
  canRedo: boolean;
  /** Stands for the change undo would take back: another one once anything else has been done. */
  latest: object | undefined;
  /** What undo would take back, and what redo would bring back, in the words of the history. */
  undoLabel: string | undefined;
  redoLabel: string | undefined;
  /** The model has been deleted, and takes no edits. */
  gone: boolean;
  selection: Selection;
  /**
   * Edits that pass the same `visit`, with nothing done between them, are undone in one step.
   * @returns null when applied.
   */
  edit: (summary: string, operations: Operation[], visit?: object, options?: EditOptions) => EditError | null;
  /**
   * Shows the change taken back at once. Resolves when the server has answered: empty when fully undone, or what
   * stood in the way, with nothing changed. Null when it was not done for another reason: the change had not been
   * saved, the reversal is too large or the server refused it. notify or the answer to an earlier call says why.
   */
  undo: () => Promise<Conflict[] | null>;
  redo: () => Promise<Conflict[] | null>;
  select: (selection: Selection) => void;
  /**
   * Reads the model again, and says whether it could. Without an answer it stays as it is: this rejects only for a
   * fault in the app.
   */
  refresh: () => Promise<boolean>;
}

export interface EditorStore extends StoreApi<EditorState> {
  /** Refreshes when the tab regains focus or the network returns, until the returned function is called. */
  watch(): () => void;
  /**
   * Calls the listener as each edit, undo or redo is asked for, before anything is said about it, until the returned
   * function is called.
   */
  onTry(listener: () => void): () => void;
  /** Whether nothing shows it and everything is saved, so that it can be let go. */
  idle(): boolean;
  /**
   * Resolves once nothing is waiting, "saved"; or once it cannot be saved for now, "held"; or once something that was
   * waiting is never going to be, "lost".
   */
  settled(): Promise<Settled>;
  /**
   * Stops all timers, listeners and requests. Anything unsaved is lost: from then on edit returns an error, watch does
   * nothing, and undo and redo reject, as do those still waiting.
   */
  dispose(): void;
}

// The server's limit on a batch's summary.
const SUMMARY_LIMIT = 200;
const clip = (summary: string) =>
  summary.toWellFormed().replaceAll("\0", "").slice(0, SUMMARY_LIMIT).replace(/[\uD800-\uDBFF]$/, "");

const closed = () => new Error("This editor has been closed.");

/** Told what becomes of an editor, by whoever holds on to it. */
export interface Keeper {
  /** Something that showed the editor no longer does. */
  letGo(editor: EditorStore): void;
  disposed(editor: EditorStore): void;
}

/** The state of one open model: what is on screen, what is still to be saved and what can be undone. */
export function createEditorStore(
  document: ModelDocument,
  api: EditorApi,
  notify: Notify,
  keeper?: Keeper,
): EditorStore {
  const modelId = document.id;
  const copy = createServerCopy(document);
  let catching: ReturnType<typeof setTimeout> | undefined;
  let catchFailures = 0;
  let screen = copy.graph;
  let selection: Selection = { nodes: new Set(), edges: new Set() };
  let gone = false;
  let disposed = false;
  const watchers = new Set<() => void>();
  const tryListeners = new Set<() => void>();
  const history = createHistory(() => saver.batches());

  function publish(): void {
    selection = pruned(selection, screen);
    const undo = history.next("undo");
    const redo = history.next("redo");
    store.setState({
      graph: screen,
      revision: copy.revision,
      gone,
      selection,
      saveState: saver.state,
      canUndo: undo !== undefined,
      canRedo: redo !== undefined,
      latest: undo,
      undoLabel: undo?.label,
      redoLabel: redo?.label,
    });
  }

  /** Makes the screen anew from the server's graph and what is still to be saved. */
  function rebuild(): void {
    screen = keepIdentity(screen, replay(copy.graph, saver.batches()));
    publish();
  }

  /** Takes a model as read from the server, which was asked for when `known` was the latest revision. */
  function take(model: ModelDocument, known: number): void {
    if (disposed) return;
    const queued = saver.batches();
    const outcome = copy.offer(model, known, {
      gone,
      anySent: queued.some(isSent),
      laterSent: queued.slice(1).some(isSent),
    });
    if (outcome === "ignored") return;
    gone = false;
    if (outcome === "taken") rebuild();
    else publish();
  }

  /** Gives up on the batches, which the server is never going to have. */
  function lose(error: ApiError, lost: Batch[]): void {
    if (isDeleted(error)) gone = true;
    for (const batch of lost.toReversed()) batch.revert(error);
    report.add(error, lost);
    copy.doubt();
    rebuild();
    for (const batch of lost) batch.answer(null);
    report.tell();
    void catchUp();
  }

  async function load(): Promise<void> {
    const known = copy.revision;
    const model = await api.getModel(modelId);
    if (!Number.isInteger(model?.revision) || !Array.isArray(model.nodes) || !Array.isArray(model.edges)) {
      throw new ApiError(200, "unexpected", "The server gave an unexpected answer.");
    }
    take(model, known);
  }

  async function refresh(): Promise<boolean> {
    if (disposed) return false;
    try {
      await load();
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (!disposed && isDeleted(error)) lose(error, saver.drop());
      return false;
    }
  }

  /** Reads the model if it is known to be out of date, and tries again until it has. */
  async function catchUp(): Promise<void> {
    clearTimeout(catching);
    // With something unsaved, the queue's end brings this round again.
    const needed = () => !disposed && !gone && copy.stale && saver.batches().length === 0;
    if (!needed()) return;
    await refresh();
    clearTimeout(catching);
    if (needed()) catching = setTimeout(() => void catchUp(), retryDelay(catchFailures++));
    else catchFailures = 0;
  }

  const saver = createSaver<Batch>({
    // An undo or redo is planned on the server's graph, so that has to be up to date.
    async prepare(batch) {
      if (!batch.source || !copy.stale) return;
      await load();
      // Only an answer older than what is known leaves it so, and nothing can be planned on that. Try again later.
      if (copy.stale) throw new ApiError(0, "stale-read", "The server's answer was out of date.");
    },
    write(batch, ahead) {
      const { batchId, summary, author, operations, source } = batch;
      if (!source) return { batchId, sessionId, summary, operations, ...(author && { author }) };
      // An undo or redo goes only in its turn: the revision it expects says nothing about what is queued ahead of it,
      // as other tabs raise the revision too.
      if (ahead > 0 || copy.stale) return null;
      rebuild();
      if (batch.operations.length === 0) return null;
      return { batchId, sessionId, summary, operations: batch.operations, expectedRevision: copy.revision };
    },
    sent(batch) {
      batch.sentAfter ??= copy.reads;
    },
    send: (request, options) => api.changeModel(modelId, request, options),
    saved(batch, { revision: confirmed, effects }) {
      // What the server did, which takes in any changes it had that this tab had not seen. An undo of this batch is
      // planned from it when its turn comes.
      batch.part.effects = effects;
      history.split(batch.entry, batch.part);
      if (copy.confirm(batch.operations, confirmed, batch.sentAfter!)) publish();
      else rebuild();
      batch.answer([]);
      if (batch.source) batch.entry.followed?.(batch.verb === "Undo" ? "undone" : "redone");
      void catchUp();
    },
    skipped(batch) {
      // Nothing was done, so a reversal of this one finds nothing either.
      history.drop(batch.entry);
      rebuild();
      if (batch.tooLarge) notify(tooMuchTo(batch.verb!), true);
      // What it was to take back may never have been saved, or never been taken back itself.
      const notDone = batch.tooLarge || batch.source!.parts.length === 0;
      batch.answer(notDone ? null : batch.conflicts);
      void catchUp();
    },
    outdated(batch) {
      batch.sentAfter = undefined;
      copy.doubt();
    },
    refused: lose,
    changed() {
      publish();
      report.tell();
    },
  });
  const report = createLostReport(saver, notify);

  function queue(batch: Omit<Batch, "batchId" | "sentAfter" | "conflicts">, graph: Graph): void {
    screen = keepIdentity(screen, graph);
    saver.add({ ...batch, batchId: randomId(), conflicts: [] });
    publish();
  }

  function tried(): void {
    for (const listener of tryListeners) listener();
  }

  function edit(summary: string, operations: Operation[], visit?: object, options: EditOptions = {}): EditError | null {
    const { author, followed, done = () => {} } = options;
    if (disposed) return { index: 0, code: "closed", message: closed().message };
    if (gone) return { index: 0, code: "not-found", message: "This model has been deleted." };
    if (operations.length > 0) tried();
    const checked = operations.length > 0 ? checkEdit(screen, operations) : undefined;
    if (checked?.error) return checked.error;
    if (!checked || checked.effects.length === 0) {
      done(null);
      return null;
    }
    const part: Part = { effects: checked.effects };
    const { entry, cleared } = history.record(clip(summary), part, visit);
    if (followed) entry.followed = followed;
    let refusal: Error | null = null;
    const batch = {
      summary: clip(summary),
      author,
      operations: checked.operations,
      entry,
      part,
      cleared,
      // On the queued batch, which by then may have been handed what an edit before it had cleared.
      revert(this: Batch, error: ApiError) {
        refusal = error;
        history.unrecord(entry, part, this.cleared!);
      },
    };
    // Before the change shows, so that what it makes is never off the screen, which would let go of the selection.
    showChanged(modelId, checked.effects, checked.graph);
    const answer = (conflicts: unknown) => done(conflicts ? null : refusal);
    queue({ ...batch, answer, abandon: done }, checked.graph);
    return null;
  }

  /** Takes the last change of one stack back, which makes an entry for the other. */
  function reverse(from: Stack, to: Stack, verb: string): Promise<Conflict[] | null> {
    if (disposed) return Promise.reject(closed());
    if (gone) return Promise.resolve(null);
    tried();
    const reversed = history.take(from);
    // An entry in the way of its own reversal is given up, so that it does not block those before it.
    if (!reversed) return Promise.resolve([]);
    const plan = planReversal(screen, effectsOf(reversed));
    const operations = plan.conflicts.length === 0 ? plan.operations : [];
    // Given up like one with something in its way, or nothing before it could be undone.
    if (!fits(operations)) {
      publish();
      notify(tooMuchTo(verb), true);
      return Promise.resolve(null);
    }
    // While the change is unconfirmed, or the screen is known to lack changes, only the server can tell what is in the
    // way, so the question waits for the batch's turn.
    const certain = !copy.stale && !saver.batches().some(({ entry }) => entry === reversed);
    const result = applyBatch(screen, operations);
    if (!result.ok || (certain && operations.length === 0)) {
      publish();
      return Promise.resolve(plan.conflicts);
    }
    const part: Part = { effects: result.effects };
    const entry = history.add(to, reversed.label, part);
    entry.followed = reversed.followed;
    const revert = (error: ApiError) => {
      history.drop(entry);
      // One whose own change has been lost is not to be had again. Nor is one too large to take back, which would be
      // refused each time and stand in the way of all before it.
      if (reversed.parts.length === 0 || error.status === 413) return;
      history.restore(from, reversed);
    };
    showChanged(modelId, result.effects, result.graph);
    const answered = new Promise<Conflict[] | null>((answer, abandon) => {
      const summary = clip(`${verb}: ${reversed.label}`);
      queue({ summary, operations, entry, part, source: reversed, verb, revert, answer, abandon }, result.graph);
    });
    // Nobody need listen, so an editor closed under an undo must not count as a fault.
    answered.catch(() => {});
    return answered;
  }

  const store = createStore<EditorState>()(() => ({
    graph: screen,
    revision: copy.revision,
    saveState: "saved",
    canUndo: false,
    canRedo: false,
    latest: undefined,
    undoLabel: undefined,
    redoLabel: undefined,
    gone,
    selection,
    edit,
    undo: () => reverse("undo", "redo", "Undo"),
    redo: () => reverse("redo", "undo", "Redo"),
    select(next) {
      selection = next;
      publish();
    },
    refresh,
  }));

  const editor: EditorStore = {
    ...store,
    watch() {
      if (disposed) return () => {};
      const look = () => void refresh();
      window.addEventListener("focus", look);
      window.addEventListener("online", look);
      const stop = () => {
        window.removeEventListener("focus", look);
        window.removeEventListener("online", look);
        watchers.delete(stop);
        keeper?.letGo(editor);
      };
      watchers.add(stop);
      return stop;
    },
    onTry(listener) {
      tryListeners.add(listener);
      return () => tryListeners.delete(listener);
    },
    idle: () => watchers.size === 0 && saver.batches().length === 0,
    settled: () => saver.settled(),
    dispose() {
      if (disposed) return;
      disposed = true;
      const unsaved = saver.batches();
      saver.dispose();
      clearTimeout(catching);
      for (const batch of unsaved) batch.abandon(closed());
      for (const stop of watchers) stop();
      keeper?.disposed(editor);
    },
  };
  return editor;
}
