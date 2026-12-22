import { applyBatch, batchSchema, planReversal } from "@strata/core";
import type { ChangeRequest, Conflict, Effect, Graph, ModelDocument, Operation, OperationError } from "@strata/core";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import { ApiError, sessionId } from "../api/client.ts";
import type { api } from "../api/client.ts";
import { randomId } from "../lib/randomId.ts";
import { graphOf, keepIdentity, pruned } from "./graph.ts";
import { createSaver } from "./saver.ts";
import type { SaveState } from "./saver.ts";

export type { SaveState };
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
  /** The model has been deleted, and takes no edits. */
  gone: boolean;
  selection: Selection;
  /** @returns null when applied. */
  edit: (summary: string, operations: Operation[]) => OperationError | null;
  /**
   * Shows the change taken back at once. Resolves when the server has answered: empty when fully undone, or what
   * stood in the way, with nothing changed. If the server refuses the whole queue, notify says so and this is empty.
   */
  undo: () => Promise<Conflict[]>;
  redo: () => Promise<Conflict[]>;
  select: (selection: Selection) => void;
  /** Reads the model again. Never rejects: without an answer the model stays as it is. */
  refresh: () => Promise<void>;
}

export interface EditorStore extends StoreApi<EditorState> {
  /** Refreshes when the tab regains focus or the network returns, until the returned function is called. */
  watch(): () => void;
  /** Stops all timers, listeners and requests. Anything unsaved is lost. */
  dispose(): void;
}

const UNDO_LIMIT = 100;
// The server's limit on a batch's summary.
const SUMMARY_LIMIT = 200;
// How many lost changes a message names.
const NAMED = 10;

/** One change in the history: what it did, so that it can be taken back. */
interface Entry {
  label: string;
  /** What this tab expects the batch to do until the server says what it did. Empty if there is nothing to take back. */
  effects: Effect[];
}

type Stack = "undo" | "redo";

interface Batch {
  batchId: string;
  summary: string;
  operations: Operation[];
  /** The history entry this batch makes. */
  entry: Entry;
  /** For an undo or a redo, the entry it takes back. */
  source?: Entry;
  /**
   * Set once the server may have it: the revision this tab knew of then, which its expected effects go with, or -1
   * if it already knew that it lacked changes.
   */
  sentAt?: number;
  /** What stands in the way of an undo or a redo that has not been sent. */
  conflicts: Conflict[];
  /** Puts the history back as it was before this batch, which is never going to be saved. */
  revert(): void;
  answer(conflicts: Conflict[]): void;
}

const clip = (summary: string) =>
  summary.toWellFormed().replaceAll("\0", "").slice(0, SUMMARY_LIMIT).replace(/[\uD800-\uDBFF]$/, "");

const isDeleted = (error: unknown) => error instanceof ApiError && error.status === 404 && error.code === "not-found";

function lostMessage(reason: ApiError, lost: Batch[]): string {
  const names = lost.slice(0, NAMED).map(({ summary }) => `“${summary}”`);
  if (lost.length > NAMED) names.push(`and ${lost.length - NAMED} more`);
  const which = lost.length === 1 ? "This change was not saved" : "These changes were not saved";
  const list = lost.length === 0 ? "" : ` ${which}: ${names.join(", ")}.`;
  if (isDeleted(reason)) return `This model has been deleted.${list}`;
  if (reason.status === 413) return `A change was too large to save.${list}`;
  return `The server refused a change, perhaps because someone else removed what it was about.${list}`;
}

/** The state of one open model: what is on screen, what is still to be saved and what can be undone. */
export function createEditorStore(
  document: ModelDocument,
  api: EditorApi,
  notify: (message: string) => void,
): EditorStore {
  const modelId = document.id;
  // The model as the server last gave it, plus the batches it has confirmed since.
  let server = graphOf(document);
  let revision = document.revision;
  // Set when the server is known to hold changes that `server` lacks.
  let stale = false;
  let screen = server;
  let selection: Selection = { nodes: new Set(), edges: new Set() };
  let gone = false;
  let disposed = false;
  const history: Record<Stack, Entry[]> = { undo: [], redo: [] };
  const watchers = new Set<() => void>();

  const has = (stack: Stack) => history[stack].some(({ effects }) => effects.length > 0);

  function forget(stack: Stack, entry: Entry): void {
    history[stack] = history[stack].filter((other) => other !== entry);
  }

  function publish(): void {
    selection = pruned(selection, screen);
    store.setState({
      graph: screen,
      revision,
      gone,
      selection,
      saveState: saver.state,
      canUndo: has("undo"),
      canRedo: has("redo"),
    });
  }

  /** Makes the screen anew: the server's graph with every unconfirmed batch applied to it again, in order. */
  function rebuild(): void {
    let graph = server;
    for (const batch of saver.batches()) {
      // An undo or redo still to be sent is planned again, so that it overwrites nothing that is new.
      if (batch.source && batch.sentAt === undefined) {
        const plan = planReversal(graph, batch.source.effects);
        batch.conflicts = plan.conflicts;
        batch.operations = plan.conflicts.length > 0 ? [] : plan.operations;
      }
      // One that no longer applies stays off the screen but in the queue, for the server to decide: it may have the
      // batch already.
      const result = applyBatch(graph, batch.operations);
      if (!result.ok) continue;
      graph = result.graph;
      // Once sent, the graph may include the batch already, and applying it again says nothing of what it did.
      if (batch.sentAt === undefined) batch.entry.effects = result.effects;
    }
    screen = keepIdentity(screen, graph);
    publish();
  }

  /** Takes a model as read from the server, unless it is older than what is known. */
  function take(model: ModelDocument): void {
    if (disposed || model.revision < revision) return;
    const current = !gone && !stale && model.revision === revision;
    gone = false;
    if (current) return publish();
    server = graphOf(model);
    revision = model.revision;
    stale = false;
    rebuild();
  }

  /** Gives up on the batches, which the server is never going to have, and says so. */
  function lose(reason: ApiError, lost: Batch[]): void {
    const news = !gone || lost.length > 0;
    if (isDeleted(reason)) gone = true;
    for (const batch of lost.toReversed()) batch.revert();
    stale = true;
    rebuild();
    for (const batch of lost) batch.answer([]);
    if (news) notify(lostMessage(reason, lost));
    if (!gone) void refresh();
  }

  const load = async () => take(await api.getModel(modelId));

  async function refresh(): Promise<void> {
    try {
      await load();
    } catch (error) {
      if (!disposed && isDeleted(error)) lose(error as ApiError, saver.drop());
    }
  }

  function draft({ batchId, summary, operations, source }: Batch, ahead: number): ChangeRequest | null {
    const request = { batchId, sessionId, summary, operations };
    if (!source) return request;
    if (stale || operations.length === 0) return null;
    // Sent ahead of its turn it would be accepted as planned, so what it takes back must still be expected rightly.
    const before = saver.batches().slice(0, ahead);
    const doubtful = before.some(({ sentAt }) => sentAt !== undefined && sentAt !== revision);
    if (doubtful) return null;
    return { ...request, expectedRevision: revision + ahead };
  }

  const saver = createSaver<Batch>({
    // An undo or redo is planned on the server's graph, so that has to be up to date.
    async prepare(batch) {
      if (!batch.source || !stale) return;
      await load();
      // Only an answer older than what is known leaves it so, and nothing can be planned on that. Try again later.
      if (stale) throw new ApiError(0, "stale-read", "The server's answer was out of date.");
    },
    write(batch) {
      if (batch.source) rebuild();
      return draft(batch, 0);
    },
    draft,
    sent(batch) {
      batch.sentAt ??= stale ? -1 : revision;
    },
    send: (request, options) => api.changeModel(modelId, request, options),
    saved(batch, { revision: confirmed, effects }) {
      // What the server did, which takes in any changes it had that this tab had not seen. An undo of this batch is
      // planned from it when its turn comes.
      batch.entry.effects = effects;
      // A refresh may have brought the batch in already.
      if (confirmed > revision) {
        const result = applyBatch(server, batch.operations);
        if (result.ok) server = result.graph;
        stale ||= confirmed !== revision + 1 || !result.ok;
        revision = confirmed;
        publish();
      } else {
        rebuild();
      }
      batch.answer([]);
      if (stale && saver.batches().length === 0) void refresh();
    },
    skipped(batch) {
      batch.entry.effects = [];
      forget("undo", batch.entry);
      forget("redo", batch.entry);
      rebuild();
      batch.answer(batch.conflicts);
    },
    outdated(batch) {
      batch.sentAt = undefined;
      stale = true;
    },
    refused: lose,
    changed: () => publish(),
  });

  function queue(batch: Omit<Batch, "batchId" | "sentAt" | "conflicts">, graph: Graph): void {
    screen = keepIdentity(screen, graph);
    saver.add({ ...batch, batchId: randomId(), conflicts: [] });
    publish();
  }

  function edit(summary: string, operations: Operation[]): OperationError | null {
    if (gone) return { index: 0, code: "not-found", message: "This model has been deleted." };
    if (operations.length === 0) return null;
    // The server would refuse an invalid value and take the whole queue with it.
    const parsed = batchSchema.safeParse(operations);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      return { index: Number(issue?.path[0] ?? 0), code: "invalid", message: issue?.message ?? "Invalid change." };
    }
    const result = applyBatch(screen, parsed.data);
    if (!result.ok) return result.error;
    if (result.effects.length === 0) return null;
    const entry: Entry = { label: clip(summary), effects: result.effects };
    const redo = history.redo;
    history.redo = [];
    history.undo = [...history.undo, entry].slice(-UNDO_LIMIT);
    const revert = () => {
      forget("undo", entry);
      history.redo = redo;
    };
    queue({ summary: entry.label, operations: parsed.data, entry, revert, answer: () => {} }, result.graph);
    return null;
  }

  /** Takes the last change of one stack back, which makes an entry for the other. */
  function reverse(from: Stack, to: Stack, verb: string): Promise<Conflict[]> {
    if (gone) return Promise.resolve([]);
    let source = history[from].pop();
    while (source && source.effects.length === 0) source = history[from].pop();
    if (!source) return Promise.resolve([]);
    // An entry in the way of its own reversal is given up, so that it does not block those before it.
    const reversed = source;
    const plan = planReversal(screen, reversed.effects);
    const operations = plan.conflicts.length === 0 ? plan.operations : [];
    // While the change is unconfirmed, or the screen is known to lack changes, only the server can tell what is in the
    // way, so the question waits for the batch's turn.
    const certain = !stale && !saver.batches().some(({ entry }) => entry === reversed);
    const result = applyBatch(screen, operations);
    if (!result.ok || (certain && operations.length === 0)) {
      publish();
      return Promise.resolve(plan.conflicts);
    }
    const entry: Entry = { label: reversed.label, effects: result.effects };
    history[to].push(entry);
    const revert = () => {
      forget(to, entry);
      history[from].push(reversed);
    };
    return new Promise((answer) => {
      const summary = clip(`${verb}: ${reversed.label}`);
      queue({ summary, operations, entry, source: reversed, revert, answer }, result.graph);
    });
  }

  const store = createStore<EditorState>()(() => ({
    graph: screen,
    revision,
    saveState: "saved",
    canUndo: false,
    canRedo: false,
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
      const look = () => void refresh();
      window.addEventListener("focus", look);
      window.addEventListener("online", look);
      const stop = () => {
        window.removeEventListener("focus", look);
        window.removeEventListener("online", look);
        watchers.delete(stop);
      };
      watchers.add(stop);
      return stop;
    },
    dispose() {
      disposed = true;
      saver.dispose();
      for (const stop of watchers) stop();
      if (editors.get(modelId) === editor) editors.delete(modelId);
    },
  };
  return editor;
}

// The models opened in this tab. A store outlives its page, so that leaving it neither loses nor repeats an edit, and
// the history is still there on the way back.
const editors = new Map<string, EditorStore>();

export const findEditor = (modelId: string): EditorStore | undefined => editors.get(modelId);

/** The tab's store for a model, made from the document if it has none yet. */
export function openEditor(document: ModelDocument, api: EditorApi, notify: (message: string) => void): EditorStore {
  let editor = editors.get(document.id);
  if (!editor) {
    editor = createEditorStore(document, api, notify);
    editors.set(document.id, editor);
  }
  return editor;
}
