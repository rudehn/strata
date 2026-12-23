// Random edits, undos, lost replies, failures, refusals, time offline and refreshes, against one server running core.
import { applyBatch, emptyGraph } from "@strata/core";
import type { Graph, GraphNode, Operation } from "@strata/core";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { modelServer } from "./fakeModelServer.ts";
import { createEditorStore } from "./store.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const node = (of: string, parentId: string | null = null): GraphNode => ({
  id: of,
  parentId,
  type: "service",
  name: "New",
  description: "",
  properties: {},
  x: 0,
  y: 0,
  width: 100,
  height: 50,
});

const applied = (graph: Graph, operations: Operation[]) => {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
};

/** What one tab may do to a graph. Each uses `n` to make what it writes unlike anything written before. */
const EDITS = {
  add: (_graph: Graph, _pick: number, n: number): Operation[] => [{ op: "addNode", node: node(id(n)) }],
  addInside: (graph: Graph, pick: number, n: number): Operation[] => [
    { op: "addNode", node: node(id(n), at(graph.nodes, pick) ?? null) },
  ],
  mark: (graph: Graph, pick: number, n: number) =>
    on(at(graph.nodes, pick), (of) => ({
      op: "updateNode",
      id: of,
      properties: { [`k${n}`]: { kind: "boolean", value: true } },
    })),
  rename: (graph: Graph, pick: number, n: number) =>
    on(at(graph.nodes, pick), (of) => ({ op: "updateNode", id: of, set: { name: `Name ${n}` } })),
  move: (graph: Graph, pick: number, n: number) =>
    on(at(graph.nodes, pick), (of) => ({ op: "updateNode", id: of, set: { x: n, y: n } })),
  // May ask for a loop, which the store refuses.
  reparent: (graph: Graph, pick: number) =>
    on(at(graph.nodes, pick), (of) => ({
      op: "updateNode",
      id: of,
      set: { parentId: pick % 3 === 0 ? null : (at(graph.nodes, pick + 1) ?? null) },
    })),
  connect: (graph: Graph, pick: number, n: number) =>
    on(at(graph.nodes, pick), (sourceId) => {
      const edge = { id: id(n), type: "", name: "", properties: {}, sourceId, targetId: at(graph.nodes, pick + 1)! };
      return { op: "addEdge", edge };
    }),
  reconnect: (graph: Graph, pick: number) =>
    on(at(graph.edges, pick), (of) => ({ op: "updateEdge", id: of, set: { targetId: at(graph.nodes, pick + 1) } })),
  disconnect: (graph: Graph, pick: number) => on(at(graph.edges, pick), (of) => ({ op: "removeEdge", id: of })),
  remove: (graph: Graph, pick: number) => on(at(graph.nodes, pick), (of) => ({ op: "removeNode", id: of })),
};

type Kind = keyof typeof EDITS;

function at(records: ReadonlyMap<string, unknown>, pick: number): string | undefined {
  return [...records.keys()].sort()[pick % records.size];
}

function on(target: string | undefined, operation: (target: string) => Operation): Operation[] {
  return target === undefined ? [] : [operation(target)];
}

const ALL = Object.keys(EDITS) as Kind[];
/** The kinds that take nothing away. */
const ADDITIVE: Kind[] = ["add", "addInside", "mark", "rename", "move", "connect"];

const pick = fc.nat(20);
const tab = fc.constantFrom(0, 1);
const change = fc.record({ kind: fc.constantFrom(...ALL), pick });

/** Typing in a field, which saves again and again. A visit is to one field of one thing. */
const typing = fc.record({ do: fc.constant("type"), tab, visit: fc.nat(2), pick });

const command = fc.oneof(
  { weight: 9, arbitrary: typing },
  { weight: 9, arbitrary: fc.record({ do: fc.constant("edit"), tab, changes: fc.tuple(change) }) },
  {
    weight: 3,
    arbitrary: fc.record({ do: fc.constant("edit"), tab, changes: fc.array(change, { minLength: 2, maxLength: 3 }) }),
  },
  { weight: 6, arbitrary: fc.record({ do: fc.constantFrom("undo", "redo"), tab }) },
  {
    weight: 3,
    arbitrary: fc.record({ do: fc.constantFrom("offline", "online", "lose", "fail", "refresh", "hide"), tab }),
  },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("wait"), ms: fc.constantFrom(0, 1, 10, 100, 1000, 20_000) }) },
);

/** As above, but only the second tab goes offline, and now and then the server refuses a change for what it is. */
const refusing = fc.oneof(
  { weight: 9, arbitrary: typing },
  { weight: 12, arbitrary: fc.record({ do: fc.constant("edit"), tab, changes: fc.array(change, { minLength: 1, maxLength: 2 }) }) },
  { weight: 8, arbitrary: fc.record({ do: fc.constantFrom("undo", "redo"), tab }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom("offline", "online"), tab: fc.constant(1) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("condemn"), tab, status: fc.constantFrom(400, 413, 422) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constantFrom("lose", "fail", "refresh", "hide"), tab }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("wait"), ms: fc.constantFrom(0, 1, 10, 100, 1000, 20_000) }) },
);

type Command = typeof command extends fc.Arbitrary<infer T> ? T : never;
type Refusing = typeof refusing extends fc.Arbitrary<infer T> ? T : never;
type Edit = Extract<Command, { changes: unknown }>;

const commands = fc.array(command, { minLength: 1, maxLength: 80, size: "max" });
const refusedCommands = fc.array(refusing, { minLength: 1, maxLength: 60, size: "max" });
const delays = fc.array(fc.constantFrom(0, 1, 5, 50, 500), { minLength: 1, maxLength: 8 });

/** A server with three nodes and an edge, and as many tabs on it as asked for. */
function setUp(count: number, pauses: number[], keepaliveInOrder = false) {
  const server = modelServer();
  const seeded = [901, 902, 903].map((n): Operation => ({ op: "addNode", node: node(id(n)) }));
  const ends = { sourceId: id(901), targetId: id(902) };
  seeded.push({ op: "addEdge", edge: { id: id(904), type: "", name: "", properties: {}, ...ends } });
  server.change({ batchId: id(900), sessionId: id(999), summary: "Seed", operations: seeded });

  let requests = 0;
  const tabs = Array.from({ length: count }, () => {
    const client = server.client();
    client.delay = () => pauses[requests++ % pauses.length]!;
    client.keepaliveInOrder = keepaliveInOrder;
    const notices: string[] = [];
    const store = createEditorStore(server.document(), client.api, (message) => notices.push(message));
    const stop = store.watch();
    return { client, notices, store, stop };
  });
  return { server, tabs };
}

type Tab = ReturnType<typeof setUp>["tabs"][number];

/** The operations of one edit, each worked out on the graph the ones before it leave. */
function compose(graph: Graph, changes: { kind: Kind; pick: number }[], n: number, allowed: Kind[]): Operation[] {
  const operations: Operation[] = [];
  let scratch = graph;
  for (const [index, { kind, pick }] of changes.entries()) {
    const next = EDITS[allowed.includes(kind) ? kind : "add"](scratch, pick, n * 10 + index);
    const result = applyBatch(scratch, next);
    if (!result.ok) continue;
    scratch = result.graph;
    operations.push(...next);
  }
  // Adding and removing in one edit can come to nothing, which no screen of the app asks for.
  return difference(graph, scratch).size > 0 ? operations : [];
}

/**
 * The visits a run types in. Each keeps to the node it began in, and to its name or its place, so that a visit is one
 * field as it is in the app, and an undo of it is not refused for the sake of another.
 */
function visits() {
  const all = new Map<string, { token: object; node: string }>();
  return (name: string, graph: Graph, pick: number, n: number) => {
    const visit = all.get(name) ?? { token: {}, node: at(graph.nodes, pick) ?? "" };
    all.set(name, visit);
    const set = name.endsWith("0") ? { x: n * 10, y: n * 10 } : { name: `Name ${n * 10}` };
    const operations: Operation[] = graph.nodes.has(visit.node) ? [{ op: "updateNode", id: visit.node, set }] : [];
    return { token: visit.token, operations };
  };
}

/** The visit a summary is from, which all its saves and their reversals have in common. */
const visitOf = (summary: string) => /visit \d\.\d/.exec(summary)?.[0];

/** Does what a command says to a tab's connection, or nothing for the other commands. */
function connection({ client, store }: Tab, step: Command | Refusing): void {
  if (step.do === "offline" || step.do === "online") {
    client.offline = step.do === "offline";
    if (!client.offline) window.dispatchEvent(new Event("online"));
  } else if (step.do === "lose") client.loseReplies += 1;
  else if (step.do === "fail") client.serverErrors += 1;
  else if (step.do === "refresh") void store.getState().refresh();
  else if (step.do === "hide") window.dispatchEvent(new Event("pagehide"));
  else if (step.do === "condemn") client.condemn = new ApiError((step as { status: number }).status, "not-found", "No.");
}

/** Lets every queue empty. Nothing is refreshed by hand or by the browser from here on. */
async function reconnect(tabs: Tab[]): Promise<void> {
  for (const { client, stop } of tabs) {
    stop();
    client.offline = false;
    client.loseReplies = 0;
    client.serverErrors = 0;
    client.condemn = undefined;
  }
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(10 * 60_000);
}

/** What a graph holds, field by field, so that two can be compared one field at a time. */
function fieldsOf(graph: Graph): Map<string, unknown> {
  const fields = new Map<string, unknown>([
    ["model:name", graph.name],
    ["model:description", graph.description],
  ]);
  for (const record of [...graph.nodes.values(), ...graph.edges.values()]) {
    const { properties, ...plain } = record;
    fields.set(record.id, "there");
    for (const [field, value] of Object.entries(plain)) fields.set(`${record.id}:${field}`, value);
    for (const [key, value] of Object.entries(properties)) fields.set(`${record.id}:properties.${key}`, value);
  }
  return fields;
}

/** What differs between two graphs: for each field, what it was and what it became. */
function difference(before: Graph, after: Graph): Map<string, [unknown, unknown]> {
  const was = fieldsOf(before);
  const is = fieldsOf(after);
  const changed = new Map<string, [unknown, unknown]>();
  for (const field of new Set([...was.keys(), ...is.keys()])) {
    if (JSON.stringify(was.get(field)) !== JSON.stringify(is.get(field))) {
      changed.set(field, [was.get(field), is.get(field)]);
    }
  }
  return changed;
}

/**
 * Replays the server's log. Each undo or redo must set every field its change had set back to the value from before
 * it, touch nothing else, and find no other value there.
 */
function checkReversals(log: { summary: string; operations: Operation[] }[]): void {
  let graph = emptyGraph("Shop");
  const done: { summary: string; changed: Map<string, [unknown, unknown]> }[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  /**
   * A visit's saves are one step, unless someone else wrote in between. So a reversal of it may take a field back to
   * what any of its writes found there, as long as nothing but the visit has written it since.
   */
  function checkVisit(summary: string, visit: string, changed: Map<string, [unknown, unknown]>): void {
    for (const [field, [from, to]] of changed) {
      const writes = done.filter((entry) => visitOf(entry.summary) === visit && entry.changed.has(field));
      let expected = from;
      const reached = writes.findLast((write) => {
        const [was, became] = write.changed.get(field)!;
        if (!same(became, expected)) return false;
        expected = was;
        return same(was, to);
      });
      expect(reached, `${summary} took ${field} back past what someone else wrote`).toBeDefined();
    }
  }
  for (const { summary, operations } of log) {
    const next = applied(graph, operations);
    const changed = difference(graph, next);
    const [, verb, label] = /^(Undo|Redo): (.*)$/.exec(summary) ?? [];
    const visit = visitOf(summary);
    if (verb && visit) checkVisit(summary, visit, changed);
    else if (verb) {
      const reversible = verb === "Undo" ? [label, `Redo: ${label}`] : [`Undo: ${label}`];
      const reversed = done.findLast((entry) => reversible.includes(entry.summary));
      expect(reversed, `${summary} came before what it reverses`).toBeDefined();
      for (const [field, [from, to]] of changed) {
        expect(reversed!.changed.get(field), `${summary} touched ${field}`).toEqual([to, from]);
      }
      const now = fieldsOf(next);
      for (const [field, [from]] of reversed!.changed) {
        expect(now.get(field), `${summary} left ${field} changed`).toEqual(from);
      }
    }
    done.push({ summary, changed });
    graph = next;
  }
}

/** What the model has ever had, and what has at some time gone from it, also along with what it was in or joined to. */
function comingsAndGoings(log: { operations: Operation[] }[]) {
  const had = new Set<string>();
  const removed = new Set<string>();
  let graph = emptyGraph("Shop");
  for (const { operations } of log) {
    const next = applied(graph, operations);
    for (const id of [...next.nodes.keys(), ...next.edges.keys()]) had.add(id);
    for (const id of [...graph.nodes.keys(), ...graph.edges.keys()]) {
      if (!next.nodes.has(id) && !next.edges.has(id)) removed.add(id);
    }
    graph = next;
  }
  return { had, removed };
}

/** The id of what an operation removes by name, if it removes anything. */
const removedBy = (operation: Operation): string[] =>
  operation.op === "removeNode" || operation.op === "removeEdge" ? [operation.id] : [];

/**
 * Two tabs on one model. With `race`, the second only adds and changes, and at the end the first undoes all it did:
 * nothing the second had saved may be missing then.
 */
async function twoTabs(steps: (Command | Refusing)[], pauses: number[], race: boolean) {
  // Out of order, a removal sent as the page is hidden can land before an earlier edit of what it removes. The queue
  // is then refused with the removal done and no way to undo it, which is accepted: the browser warns first.
  const { server, tabs } = setUp(2, pauses, race);
  /** Every edit that was taken, with the tab that made it. */
  const edits: { name: string; by: number; operations: Operation[] }[] = [];
  const reversals: Promise<unknown>[] = [];
  let answered = 0;
  const visit = visits();

  for (const [n, step] of steps.entries()) {
    if (step.do === "wait") {
      await vi.advanceTimersByTimeAsync(step.ms);
      continue;
    }
    const by = step.tab;
    const state = tabs[by]!.store.getState();
    const additive = race && by === 1;
    if (step.do === "type") {
      const { token, operations } = visit(`${by}.${step.visit}`, state.graph, step.pick, n + 1);
      const before = state.graph;
      const name = `visit ${by}.${step.visit} edit ${n}`;
      expect(state.edit(name, operations, token)).toBeNull();
      if (tabs[by]!.store.getState().graph !== before) edits.push({ name, by, operations });
    } else if (step.do === "edit") {
      // In a race, each of the first tab's edits does one thing: an undo of several is rightly refused as a whole when
      // the second tab has changed one of them since, and the rest would stay.
      const changes = race && by === 0 ? step.changes.slice(0, 1) : step.changes;
      const operations = compose(state.graph, changes, n + 1, additive ? ADDITIVE : ALL);
      const before = state.graph;
      const name = `edit ${n}`;
      expect(state.edit(name, operations)).toBeNull();
      // An edit that changed nothing is not saved.
      if (tabs[by]!.store.getState().graph !== before) edits.push({ name, by, operations });
    } else if (step.do === "undo" || step.do === "redo") {
      if (!additive) reversals.push((step.do === "undo" ? state.undo() : state.redo()).then(() => (answered += 1)));
    } else connection(tabs[by]!, step);
  }
  await reconnect(tabs);

  // A tab learns of the others' changes from the reply to its next save, and then reads the model by itself.
  for (const [n, by] of [0, 1, 0].entries()) {
    const { store } = tabs[by]!;
    const name = `final ${n}`;
    const operations = EDITS.add(store.getState().graph, 0, 2000 + n);
    expect(store.getState().edit(name, operations)).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    const state = store.getState();
    expect(state.saveState).toBe("saved");
    expect(state.graph).toEqual(server.graph);
    expect(state.revision).toBe(server.revision);
  }
  expect(answered).toBe(reversals.length);
  expect(vi.getTimerCount()).toBe(0);

  if (race) {
    const { store } = tabs[0]!;
    while (store.getState().canUndo) {
      reversals.push(store.getState().undo().then(() => (answered += 1)));
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(answered).toBe(reversals.length);
    expectSecondsWork();
  }

  /** Everything the second tab had saved is there. */
  function expectSecondsWork() {
    const names = new Map<string, string>();
    for (const { summary } of server.log) {
      const edit = edits.find(({ name, by }) => by === 1 && name === summary);
      for (const operation of edit?.operations ?? []) {
        if (operation.op === "addNode") expect(server.graph.nodes.has(operation.node.id), summary).toBe(true);
        if (operation.op === "addEdge") expect(server.graph.edges.has(operation.edge.id), summary).toBe(true);
        if (operation.op !== "updateNode") continue;
        if (operation.set?.name !== undefined) names.set(operation.id, operation.set.name);
        for (const key of Object.keys(operation.properties ?? {})) {
          expect(Object.keys(server.graph.nodes.get(operation.id)?.properties ?? {}), summary).toContain(key);
        }
      }
    }
    for (const [of, name] of names) expect(server.graph.nodes.get(of)?.name).toBe(name);
  }

  // What is left to undo can be, and leaves each tab showing what the server has: no refused edit left a step behind.
  if (!race) {
    for (const { store } of tabs) {
      while (store.getState().canUndo) {
        void store.getState().undo();
        await vi.advanceTimersByTimeAsync(60_000);
      }
      expect(store.getState().saveState).toBe("saved");
      expect(store.getState().graph).toEqual(server.graph);
    }
  }

  const summaries = server.log.map(({ summary }) => summary);
  const { had, removed } = comingsAndGoings(server.log);
  for (const { name, by, operations } of edits) {
    // Nothing is lost that the server would have taken: it refused what is missing, for what that itself was.
    if (!summaries.includes(name)) expect(server.refused, `${name} was dropped unrefused`).toContain(name);
    // Saved, or said to be lost. Never neither.
    const notices = tabs[by]!.notices.join();
    const told = notices.includes(`“${name}”`) || notices.includes(" more");
    // But a deletion is not one to tell of where there is nothing to delete: someone else did it, or what it was to
    // delete never came to be.
    const gone = (of: string) => removed.has(of) || !had.has(of);
    const done = operations.every((operation) => removedBy(operation).some(gone));
    expect(summaries.includes(name) || told || done, `${name} vanished`).toBe(true);
  }
  checkReversals(server.log);

  for (const { store } of tabs) store.dispose();
}

/** A step the model expects the history to hold. */
interface Step {
  from: Graph;
  to: Graph;
  visit?: object;
}

const changes = ({ from, to }: Step) => difference(from, to).size > 0;

/** Takes the last step that changed anything, leaving those that did not. */
function take(steps: Step[]): Step | undefined {
  const at = steps.findLastIndex(changes);
  return at < 0 ? undefined : steps.splice(at, 1)[0];
}

/** One tab, checked at every step against a stack of the steps it has been through. */
async function oneTab(steps: Command[], pauses: number[]) {
  const { server, tabs } = setUp(1, pauses, true);
  const [only] = tabs as [Tab];
  const past: Step[] = [];
  let future: Step[] = [];
  let present = only.store.getState().graph;
  const answers: Promise<unknown>[] = [];
  const visit = visits();

  for (const [n, step] of steps.entries()) {
    const state = only.store.getState();
    if (step.do === "wait") await vi.advanceTimersByTimeAsync(step.ms);
    else if (step.do === "edit" || step.do === "type") {
      const visited = step.do === "type" ? visit(`0.${step.visit}`, state.graph, step.pick, n + 1) : undefined;
      const operations = visited?.operations ?? compose(state.graph, (step as Edit).changes, n + 1, ALL);
      const typed = visited?.token;
      const name = step.do === "type" ? `visit 0.${step.visit} edit ${n}` : `edit ${n}`;
      expect(state.edit(name, operations, typed)).toBeNull();
      const next = operations.length > 0 ? applied(present, operations) : present;
      if (difference(present, next).size > 0) {
        const last = past.at(-1);
        if (typed && last?.visit === typed) last.to = next;
        else past.push({ from: present, to: next, visit: typed });
        future = [];
        present = next;
      }
    } else if (step.do === "undo" && past.some(changes)) {
      // What the step did is taken out of the present, which steps that changed nothing leave as it was.
      const taken = take(past)!;
      future.push({ from: taken.from, to: present });
      present = taken.from;
      answers.push(state.undo());
    } else if (step.do === "redo" && future.length > 0) {
      const taken = future.pop()!;
      past.push({ from: present, to: taken.to });
      present = taken.to;
      answers.push(state.redo());
    } else connection(only, step);

    const now = only.store.getState();
    expect(now.graph, `after step ${n}: ${step.do}`).toEqual(present);
    expect([now.canUndo, now.canRedo]).toEqual([past.some(changes), future.length > 0]);
  }
  await reconnect(tabs);

  expect(only.store.getState().saveState).toBe("saved");
  expect(only.store.getState().graph).toEqual(present);
  expect(server.graph).toEqual(present);
  expect(await Promise.all(answers)).toEqual(answers.map(() => []));
  expect(only.notices).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  checkReversals(server.log);
  only.store.dispose();
}

// Set STORE_RUNS to look harder than a test run can afford to.
const RUNS = { numRuns: Number(process.env.STORE_RUNS ?? 300) };
const TIMEOUT = Math.max(300_000, RUNS.numRuns * 100);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("random editing", () => {
  it("in one tab, shows what undoing and redoing should, and saves it", async () => {
    await fc.assert(fc.asyncProperty(commands, delays, oneTab), RUNS);
  }, TIMEOUT);

  it("in two tabs, ends with both showing what the server has, and no edit silently lost", async () => {
    await fc.assert(
      fc.asyncProperty(commands, delays, (steps, pauses) => twoTabs(steps, pauses, false)),
      RUNS,
    );
  }, TIMEOUT);

  it("in two tabs, one going offline and on, loses only what the server refuses, one by one", async () => {
    await fc.assert(
      fc.asyncProperty(refusedCommands, delays, (steps, pauses) => twoTabs(steps, pauses, false)),
      RUNS,
    );
  }, TIMEOUT);

  it("in two tabs, loses none of one's work when the other undoes everything it did", async () => {
    await fc.assert(
      fc.asyncProperty(commands, delays, (steps, pauses) => twoTabs(steps, pauses, true)),
      RUNS,
    );
  }, TIMEOUT);
});
