import { applyBatch, batchSchema, LIMITS, planReversal, sameValue } from "@strata/core";
import type { Conflict, Effect, ErrorCode, Graph, ModelDocument, Operation, OperationError } from "@strata/core";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import { ApiError, sessionId } from "../api/client.ts";
import type { api } from "../api/client.ts";
import { randomId } from "../lib/randomId.ts";
import { fits } from "./batchSize.ts";
import { showChanged } from "./hiddenTypes.ts";
import { graphOf, keepIdentity, pruned } from "./graph.ts";
import { createSaver, retryDelay } from "./saver.ts";
import type { SaveState } from "./saver.ts";

/** Why an edit was not made: core's refusal, or one of the editor's own. */
export type EditError = Omit<OperationError, "code"> & { code: ErrorCode | "closed" | "invalid" };

export type { SaveState };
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
  edit: (summary: string, operations: Operation[], visit?: object) => EditError | null;
  /**
   * Shows the change taken back at once. Resolves when the server has answered: empty when fully undone, or what
   * stood in the way, with nothing changed. Null when it was not done for another reason: the change had not been
   * saved, the reversal is too large or the server refused it. notify or the answer to an earlier call says why.
   */
  undo: () => Promise<Conflict[] | null>;
  redo: () => Promise<Conflict[] | null>;
  select: (selection: Selection) => void;
  /** Reads the model again. Without an answer it stays as it is: this rejects only for a fault in the app. */
  refresh: () => Promise<void>;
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
   * Stops all timers, listeners and requests. Anything unsaved is lost: from then on edit returns an error, watch does
   * nothing, and undo and redo reject, as do those still waiting.
   */
  dispose(): void;
}

const UNDO_LIMIT = 100;
const TOO_MUCH = "That is too much to change at once. Nothing was changed.";
const TOO_MUCH_TO_DELETE = "That is too much to delete at once, because it could not be undone. Delete it in parts.";
const tooMuchTo = (verb: string) => `That is too much to ${verb.toLowerCase()} at once. Nothing was changed.`;
// The server's limit on a batch's summary.
const SUMMARY_LIMIT = 200;
// How many editors that nothing shows are kept, for their history.
const KEPT = 3;
// How many lost changes a message names.
const NAMED = 10;

/** What one batch did. */
interface Part {
  /** What this tab expects the batch to do until the server says what it did. Empty if there is nothing to take back. */
  effects: Effect[];
}

/** One step in the history: what was done, so that it can be taken back. */
interface Entry {
  label: string;
  parts: Part[];
  /** What the parts were typed in, if in a field: later batches from the same visit join this step. */
  visit?: object;
  /** Its place among all the steps, which puts it back where it was once it has been taken out. */
  order: number;
}

const inOrder = (entries: Entry[]) => entries.toSorted((a, b) => a.order - b.order);

const effectsOf = ({ parts }: Entry) => parts.flatMap(({ effects }) => effects);

type Change = Extract<Effect, { field: string }>;

const fieldOf = ({ entity, id, field }: Change) => `${entity}:${id}:${field}`;

/** Whether the part found each field as the parts before it left it: else someone else wrote there in between. */
function follows(before: Part[], { effects }: Part): boolean {
  const left = new Map<string, unknown>();
  for (const part of before) {
    for (const effect of part.effects) if ("field" in effect) left.set(fieldOf(effect), effect.after);
  }
  return effects.every(
    (effect) => !("field" in effect) || !left.has(fieldOf(effect)) || sameValue(left.get(fieldOf(effect)), effect.before),
  );
}

/** Whether there is anything to take back: not so for a field left as it was found. */
function undoable(entry: Entry): boolean {
  const effects = effectsOf(entry);
  if (entry.parts.length < 2) return effects.length > 0;
  const ends = new Map<string, [unknown, unknown]>();
  for (const effect of effects) {
    // Only fields are typed in. Anything else is taken to have changed something.
    if (!("field" in effect)) return true;
    const key = fieldOf(effect);
    ends.set(key, [ends.has(key) ? ends.get(key)![0] : effect.before, effect.after]);
  }
  return [...ends.values()].some(([before, after]) => !sameValue(before, after));
}

type Stack = "undo" | "redo";

interface Batch {
  batchId: string;
  summary: string;
  operations: Operation[];
  /** The history entry this batch makes, or adds to. */
  entry: Entry;
  part: Part;
  /** For an undo or a redo, the entry it takes back. */
  source?: Entry;
  /** And which of the two it is. */
  verb?: string;
  /** Set once the server may have it: how many models had been taken from the server by then. */
  sentAfter?: number;
  /** What stands in the way of an undo or a redo that has not been sent. */
  conflicts: Conflict[];
  /** Set for an undo or a redo that has grown, planned again, to more than the server takes. */
  tooLarge?: boolean;
  /** For an edit, what could be redone until it was made. */
  cleared?: Entry[];
  /** Puts the history back as it was before this batch, which is never going to be saved. */
  revert(): void;
  answer(conflicts: Conflict[] | null): void;
  /** Tells whoever waits for the answer that none is coming. */
  abandon(error: Error): void;
}

/** Why an edit cannot be made, for a person: core's own words name operations and ids. */
const PLAINLY: Record<ErrorCode, string> = {
  "duplicate-id": "This has been changed elsewhere.",
  "not-found": "Something this was about has been deleted.",
  "parent-loop": "A thing cannot be inside itself.",
  "too-many-properties": `A thing can hold ${LIMITS.properties} properties.`,
};

/** Why the server's core refused a change. */
const REFUSED: Record<ErrorCode, string> = {
  "duplicate-id": "Something a change was to add is there already.",
  "not-found": "Something a change was about has been deleted.",
  "parent-loop": "A change would have put something inside itself.",
  "too-many-properties": `A change would have given something more than ${LIMITS.properties} properties.`,
};

const clip = (summary: string) =>
  summary.toWellFormed().replaceAll("\0", "").slice(0, SUMMARY_LIMIT).replace(/[\uD800-\uDBFF]$/, "");

const isSent = ({ sentAfter }: Batch) => sentAfter !== undefined;

const closed = () => new Error("This editor has been closed.");

const isDeleted = (error: unknown) => error instanceof ApiError && error.status === 404 && error.code === "not-found";

/** The batches the server refused in one go, and what it said. */
interface Refused {
  error: ApiError;
  batches: Batch[];
}

/** Why, for a person. */
function reasonFor(error: ApiError): string {
  if (error.status === 413) return "A change was too large to save.";
  if (error.status === 400) return "The server could not read a change.";
  if (error.status === 422 && Object.hasOwn(REFUSED, error.code)) return REFUSED[error.code as ErrorCode];
  return "The server refused a change.";
}

/** The ids an operation cannot do without, apart from any it adds. */
function needs(operation: Operation): (string | null | undefined)[] {
  switch (operation.op) {
    case "addNode":
      return [operation.node.parentId];
    case "addEdge":
      return [operation.edge.sourceId, operation.edge.targetId];
    case "updateNode":
      return [operation.id, operation.set?.parentId];
    case "updateEdge":
      return [operation.id, operation.set?.sourceId, operation.set?.targetId];
    case "updateModel":
      return [];
    default:
      return [operation.id];
  }
}

/**
 * One message for everything lost: each true reason once, then what was not saved.
 * @param never The ids of what the changes lost so far were to add, to which those of these are added.
 */
function lostMessage(refused: Refused[], never: Set<string>): string {
  const lost = refused.flatMap(({ batches }) => batches);
  const names = lost.slice(0, NAMED).map(({ summary }) => `“${summary}”`);
  if (lost.length > NAMED) names.push(`and ${lost.length - NAMED} more`);
  const which = lost.length === 1 ? "This change was not saved" : "These changes were not saved";
  const list = lost.length === 0 ? "" : ` ${which}: ${names.join(", ")}.`;
  if (refused.some(({ error }) => isDeleted(error))) return `This model has been deleted.${list}`;

  const reasons = new Set<string>();
  for (const { error, batches } of refused) {
    const operations = batches.flatMap((batch) => batch.operations);
    // One that only lacks what an earlier lost change was to add is lost for that one's reason.
    const follows = error.code === "not-found" && operations.flatMap(needs).some((id) => id && never.has(id));
    if (!follows) reasons.add(reasonFor(error));
    for (const operation of operations) {
      if (operation.op === "addNode") never.add(operation.node.id);
      else if (operation.op === "addEdge") never.add(operation.edge.id);
    }
  }
  // Each of them follows one that an earlier message told of.
  if (reasons.size === 0) {
    reasons.add(lost.length === 1 ? "It needed a change that was not saved." : "They needed changes that were not saved.");
  }
  return `${[...reasons].join(" ")}${list}`;
}

/** The state of one open model: what is on screen, what is still to be saved and what can be undone. */
export function createEditorStore(
  document: ModelDocument,
  api: EditorApi,
  notify: Notify,
): EditorStore {
  const modelId = document.id;
  // The model as the server last gave it, plus the batches it has confirmed since.
  let server = graphOf(document);
  let revision = document.revision;
  // Set when the server is known to hold changes that `server` lacks.
  let stale = false;
  // How many models have been taken from the server.
  let reads = 0;
  let catching: ReturnType<typeof setTimeout> | undefined;
  let catchFailures = 0;
  let screen = server;
  let selection: Selection = { nodes: new Set(), edges: new Set() };
  let gone = false;
  let disposed = false;
  const history: Record<Stack, Entry[]> = { undo: [], redo: [] };
  const watchers = new Set<() => void>();
  const tryListeners = new Set<() => void>();
  let steps = 0;
  // Refusals not yet told of, and the batches that were queued at the first of them, which may follow it for the same
  // cause. Whatever is made later cannot.
  let untold: Refused[] = [];
  let awaited = new Set<Batch>();
  // What the lost changes were to add.
  const never = new Set<string>();

  const lastOf = (stack: Stack) => history[stack].findLast(undoable);

  function forget(stack: Stack, entry: Entry): void {
    const others = (entries: Entry[]) => entries.filter((other) => other !== entry);
    history[stack] = others(history[stack]);
    if (stack === "undo") return;
    // Nor is it to come back with what an edit had cleared.
    for (const batch of saver.batches()) batch.cleared &&= others(batch.cleared);
  }

  /**
   * Makes entries redoable again. While an edit made after what is being taken back still waits, that one has cleared
   * them as far as anyone can tell, and hands them on should it be lost too.
   */
  function redoable(entries: Entry[]): void {
    const later = saver.batches().find((batch) => batch.cleared);
    if (later) later.cleared = inOrder([...later.cleared!, ...entries]);
    else history.redo = inOrder([...history.redo, ...entries]);
  }

  /**
   * Makes what a visit did before the part a step of its own, if the server says that someone else wrote in between:
   * undoing the rest then stops at what they wrote rather than going past it.
   */
  function split(entry: Entry, part: Part): void {
    const from = entry.parts.indexOf(part);
    if (from < 1 || follows(entry.parts.slice(0, from), part)) return;
    // The entry keeps the later parts, which are still to be confirmed and which the visit goes on adding to.
    const earlier: Entry = { label: entry.label, parts: entry.parts.slice(0, from), order: entry.order };
    entry.parts = entry.parts.slice(from);
    const at = history.undo.indexOf(entry);
    if (at < 0) history.undo = inOrder([...history.undo, earlier]);
    else history.undo.splice(at, 0, earlier);
  }

  function publish(): void {
    selection = pruned(selection, screen);
    store.setState({
      graph: screen,
      revision,
      gone,
      selection,
      saveState: saver.state,
      canUndo: lastOf("undo") !== undefined,
      canRedo: lastOf("redo") !== undefined,
      latest: lastOf("undo"),
      undoLabel: lastOf("undo")?.label,
      redoLabel: lastOf("redo")?.label,
    });
  }

  /** Makes the screen anew: the server's graph with every unconfirmed batch applied to it again, in order. */
  function rebuild(): void {
    let graph = server;
    for (const batch of saver.batches()) {
      // An undo or redo still to be sent is planned again, so that it overwrites nothing that is new.
      if (batch.source && batch.sentAfter === undefined) {
        const plan = planReversal(graph, effectsOf(batch.source));
        batch.conflicts = plan.conflicts;
        batch.tooLarge = plan.conflicts.length === 0 && !fits(plan.operations);
        batch.operations = plan.conflicts.length > 0 || batch.tooLarge ? [] : plan.operations;
      }
      // One that no longer applies stays off the screen but in the queue, for the server to decide: it may have the
      // batch already.
      const result = applyBatch(graph, batch.operations);
      if (!result.ok) continue;
      graph = result.graph;
      // Once sent, the graph may include the batch already, and applying it again says nothing of what it did.
      if (batch.sentAfter === undefined) batch.part.effects = result.effects;
    }
    screen = keepIdentity(screen, graph);
    publish();
  }

  /** Takes a model as read from the server, which was asked for when `known` was the latest revision. */
  function take(model: ModelDocument, known: number): void {
    if (disposed) return;
    // An older model than is known was overtaken on its way. If nothing newer came in meanwhile and nothing is on its
    // way to the server, it is the server that has gone back, as it does when restored from a backup.
    if (model.revision < revision && (known !== revision || saver.batches().some(isSent))) return;
    const current = !gone && !stale && model.revision === revision;
    gone = false;
    if (current) return publish();
    // Only a page that was hidden and lived on has sent more than the batch at the head. The server may have them all,
    // and applying them again could bring back what a later one removed. Their replies will tell; read after those.
    if (saver.batches().slice(1).some(isSent)) {
      stale = true;
      return publish();
    }
    server = graphOf(model);
    revision = model.revision;
    stale = false;
    reads += 1;
    rebuild();
  }

  /** Gives up on the batches, which the server is never going to have. */
  function lose(error: ApiError, lost: Batch[]): void {
    const news = !gone || lost.length > 0;
    if (isDeleted(error)) gone = true;
    for (const batch of lost.toReversed()) batch.revert();
    if (news) {
      if (untold.length === 0) awaited = new Set(saver.batches());
      untold.push({ error, batches: lost });
    }
    stale = true;
    rebuild();
    for (const batch of lost) batch.answer(null);
    tell();
    void catchUp();
  }

  /** Says in one message what was lost, once no more can follow it or the rest has to wait. */
  function tell(): void {
    if (untold.length === 0) return;
    if (saver.state === "saving" && saver.batches().some((batch) => awaited.has(batch))) return;
    const message = lostMessage(untold, never);
    untold = [];
    notify(message);
  }

  async function load(): Promise<void> {
    const known = revision;
    const model = await api.getModel(modelId);
    if (!Number.isInteger(model?.revision) || !Array.isArray(model.nodes) || !Array.isArray(model.edges)) {
      throw new ApiError(200, "unexpected", "The server gave an unexpected answer.");
    }
    take(model, known);
  }

  async function refresh(): Promise<void> {
    if (disposed) return;
    try {
      await load();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (!disposed && isDeleted(error)) lose(error, saver.drop());
    }
  }

  /** Reads the model if it is known to be out of date, and tries again until it has. */
  async function catchUp(): Promise<void> {
    clearTimeout(catching);
    // With something unsaved, the queue's end brings this round again.
    const needed = () => !disposed && !gone && stale && saver.batches().length === 0;
    if (!needed()) return;
    await refresh();
    clearTimeout(catching);
    if (needed()) catching = setTimeout(() => void catchUp(), retryDelay(catchFailures++));
    else catchFailures = 0;
  }

  const saver = createSaver<Batch>({
    // An undo or redo is planned on the server's graph, so that has to be up to date.
    async prepare(batch) {
      if (!batch.source || !stale) return;
      await load();
      // Only an answer older than what is known leaves it so, and nothing can be planned on that. Try again later.
      if (stale) throw new ApiError(0, "stale-read", "The server's answer was out of date.");
    },
    write(batch, ahead) {
      const { batchId, summary, operations, source } = batch;
      if (!source) return { batchId, sessionId, summary, operations };
      // An undo or redo goes only in its turn: the revision it expects says nothing about what is queued ahead of it,
      // as other tabs raise the revision too.
      if (ahead > 0 || stale) return null;
      rebuild();
      if (batch.operations.length === 0) return null;
      return { batchId, sessionId, summary, operations: batch.operations, expectedRevision: revision };
    },
    sent(batch) {
      batch.sentAfter ??= reads;
    },
    send: (request, options) => api.changeModel(modelId, request, options),
    saved(batch, { revision: confirmed, effects }) {
      // What the server did, which takes in any changes it had that this tab had not seen. An undo of this batch is
      // planned from it when its turn comes.
      batch.part.effects = effects;
      split(batch.entry, batch.part);
      // Only a model read since the batch set off can have brought it in already.
      if (confirmed <= revision && reads > batch.sentAfter!) {
        rebuild();
      } else {
        const result = applyBatch(server, batch.operations);
        if (result.ok) server = result.graph;
        stale ||= confirmed !== revision + 1 || !result.ok;
        revision = Math.max(revision, confirmed);
        publish();
      }
      batch.answer([]);
      void catchUp();
    },
    skipped(batch) {
      // Nothing was done, so a reversal of this one finds nothing either.
      batch.entry.parts = [];
      forget("undo", batch.entry);
      forget("redo", batch.entry);
      rebuild();
      if (batch.tooLarge) notify(tooMuchTo(batch.verb!), true);
      // What it was to take back may never have been saved, or never been taken back itself.
      const notDone = batch.tooLarge || batch.source!.parts.length === 0;
      batch.answer(notDone ? null : batch.conflicts);
      void catchUp();
    },
    outdated(batch) {
      batch.sentAfter = undefined;
      stale = true;
    },
    refused: lose,
    changed() {
      publish();
      tell();
    },
  });

  function queue(batch: Omit<Batch, "batchId" | "sentAfter" | "conflicts">, graph: Graph): void {
    screen = keepIdentity(screen, graph);
    saver.add({ ...batch, batchId: randomId(), conflicts: [] });
    publish();
  }

  function tried(): void {
    for (const listener of tryListeners) listener();
  }

  function edit(summary: string, operations: Operation[], visit?: object): EditError | null {
    if (disposed) return { index: 0, code: "closed", message: closed().message };
    if (gone) return { index: 0, code: "not-found", message: "This model has been deleted." };
    if (operations.length === 0) return null;
    tried();
    const removes = operations.some(({ op }) => op === "removeNode" || op === "removeEdge");
    const tooLarge = { index: 0, code: "invalid", message: removes ? TOO_MUCH_TO_DELETE : TOO_MUCH } as const;
    if (!fits(operations)) return tooLarge;
    // The server would refuse an invalid value, and the change would be shown as made only to be lost.
    const parsed = batchSchema.safeParse(operations);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      return { index: Number(issue?.path[0] ?? 0), code: "invalid", message: issue?.message ?? "Invalid change." };
    }
    const result = applyBatch(screen, parsed.data);
    if (!result.ok) return { ...result.error, message: PLAINLY[result.error.code] };
    if (result.effects.length === 0) return null;
    // One operation can remove far more than can be put back in one batch.
    if (removes && !fits(planReversal(result.graph, result.effects).operations)) return tooLarge;
    const part: Part = { effects: result.effects };
    const last = history.undo.at(-1);
    const joined = visit !== undefined && last?.visit === visit && follows(last.parts, part) ? last : undefined;
    const entry: Entry = joined ?? { label: clip(summary), parts: [], visit, order: steps++ };
    const cleared = history.redo;
    history.redo = [];
    entry.parts.push(part);
    if (!joined) history.undo = [...history.undo, entry].slice(-UNDO_LIMIT);
    const batch = {
      summary: clip(summary),
      operations: parsed.data,
      entry,
      part,
      cleared,
      // On the queued batch, which by then may have been handed what an edit before it had cleared.
      revert(this: Batch) {
        entry.parts = entry.parts.filter((other) => other !== part);
        if (entry.parts.length === 0) forget("undo", entry);
        redoable(this.cleared!);
      },
    };
    // Before the change shows, so that what it makes is never off the screen, which would let go of the selection.
    showChanged(modelId, result.effects, result.graph);
    queue({ ...batch, answer: () => {}, abandon: () => {} }, result.graph);
    return null;
  }

  /** Takes the last change of one stack back, which makes an entry for the other. */
  function reverse(from: Stack, to: Stack, verb: string): Promise<Conflict[] | null> {
    if (disposed) return Promise.reject(closed());
    if (gone) return Promise.resolve(null);
    tried();
    // Those that changed nothing stay: the server may yet say otherwise of one.
    const at = history[from].findLastIndex(undoable);
    const [source] = at < 0 ? [] : history[from].splice(at, 1);
    if (!source) return Promise.resolve([]);
    // An entry in the way of its own reversal is given up, so that it does not block those before it.
    const reversed = source;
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
    const certain = !stale && !saver.batches().some(({ entry }) => entry === reversed);
    const result = applyBatch(screen, operations);
    if (!result.ok || (certain && operations.length === 0)) {
      publish();
      return Promise.resolve(plan.conflicts);
    }
    const part: Part = { effects: result.effects };
    const entry: Entry = { label: reversed.label, parts: [part], order: steps++ };
    history[to].push(entry);
    const revert = () => {
      entry.parts = [];
      forget(to, entry);
      // One whose own change has been lost is not to be had again.
      if (reversed.parts.length === 0) return;
      if (from === "redo") redoable([reversed]);
      else history.undo = inOrder([...history.undo, reversed]);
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
    revision,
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
        // The one just left is the one most likely to be returned to.
        if (editors.get(modelId) === editor) latest(modelId, editor);
        trim();
      };
      watchers.add(stop);
      return stop;
    },
    onTry(listener) {
      tryListeners.add(listener);
      return () => tryListeners.delete(listener);
    },
    idle: () => watchers.size === 0 && saver.batches().length === 0,
    dispose() {
      if (disposed) return;
      disposed = true;
      const unsaved = saver.batches();
      saver.dispose();
      clearTimeout(catching);
      for (const batch of unsaved) batch.abandon(closed());
      for (const stop of watchers) stop();
      if (editors.get(modelId) === editor) editors.delete(modelId);
    },
  };
  return editor;
}

// The models opened in this tab, the latest last. A store outlives its page, so that leaving it neither loses nor
// repeats an edit, and the history is still there on the way back.
const editors = new Map<string, EditorStore>();

/** Lets go of all but the last few of the editors that nothing needs. */
function trim(): void {
  const idle = [...editors.values()].filter((editor) => editor.idle());
  for (const editor of idle.slice(0, -KEPT)) editor.dispose();
}

function latest(modelId: string, editor: EditorStore): EditorStore {
  editors.delete(modelId);
  editors.set(modelId, editor);
  return editor;
}

export function findEditor(modelId: string): EditorStore | undefined {
  const editor = editors.get(modelId);
  return editor && latest(modelId, editor);
}

/** The tab's store for a model, made from the document if it has none yet. */
export function openEditor(document: ModelDocument, api: EditorApi, notify: Notify): EditorStore {
  const editor = latest(document.id, editors.get(document.id) ?? createEditorStore(document, api, notify));
  trim();
  return editor;
}
