// Two tabs and one server, with random edits, undos, lost replies, time offline and refreshes.
import type { Operation } from "@strata/core";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelServer } from "./fakeModelServer.ts";
import { createEditorStore } from "./store.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const tab = fc.constantFrom(0, 1);
const pick = fc.nat(20);

const command = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constantFrom("add", "mark", "rename"), tab, pick }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom("connect", "remove"), tab, pick }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constantFrom("undo", "redo"), tab }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom("offline", "online", "lose", "refresh", "hide"), tab }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant("wait"), ms: fc.constantFrom(0, 1, 10, 100, 1000, 20_000) }) },
);

type Command = typeof command extends fc.Arbitrary<infer T> ? T : never;

async function run(commands: Command[], delays: number[]) {
  const server = modelServer();
  let requests = 0;
  const tabs = [0, 1].map(() => {
    const client = server.client();
    client.delay = () => delays[requests++ % delays.length]!;
    const notices: string[] = [];
    const store = createEditorStore(server.document(), client.api, (message) => notices.push(message));
    store.watch();
    return { client, notices, store };
  });
  /** Every edit that was taken, with the tab that made it. */
  const edits: { name: string; by: number; node: string; mark?: boolean; added?: boolean }[] = [];
  const reversals: Promise<unknown>[] = [];
  let answered = 0;
  let made = 0;

  for (const step of commands) {
    if (step.kind === "wait") {
      await vi.advanceTimersByTimeAsync(step.ms);
      continue;
    }
    const by = step.tab;
    const { client, store } = tabs[by]!;
    const state = store.getState();
    const nodes = [...state.graph.nodes.keys()].sort();
    const at = (n: number) => nodes[n % nodes.length];
    const edit = (operations: Operation[], about: { node: string; mark?: boolean; added?: boolean }) => {
      const name = `edit ${made}`;
      const before = store.getState().graph;
      expect(state.edit(name, operations)).toBeNull();
      // An edit that changed nothing is not saved.
      if (store.getState().graph !== before) edits.push({ name, by, ...about });
    };
    made += 1;
    if (step.kind === "add") {
      const node = id(made);
      const fields = { parentId: null, type: "service", description: "", x: 0, y: 0, width: 100, height: 50 };
      edit([{ op: "addNode", node: { id: node, name: "New", properties: {}, ...fields } }], { node, added: true });
    } else if (step.kind === "mark" && nodes.length > 0) {
      const node = at(step.pick)!;
      const value = { kind: "boolean" as const, value: true };
      edit([{ op: "updateNode", id: node, properties: { [`k${made}`]: value } }], { node, mark: true });
    } else if (step.kind === "rename" && nodes.length > 0) {
      const node = at(step.pick)!;
      edit([{ op: "updateNode", id: node, set: { name: `Name ${made % 3}` } }], { node });
    } else if (step.kind === "connect" && nodes.length > 0) {
      const ends = { sourceId: at(step.pick)!, targetId: at(step.pick + 1)! };
      const edge = { id: id(made), type: "", name: "", properties: {}, ...ends };
      edit([{ op: "addEdge", edge }], { node: ends.sourceId });
    } else if (step.kind === "remove" && nodes.length > 0) {
      const node = at(step.pick)!;
      edit([{ op: "removeNode", id: node }], { node });
    } else if (step.kind === "undo" || step.kind === "redo") {
      reversals.push((step.kind === "undo" ? state.undo() : state.redo()).then(() => (answered += 1)));
    } else if (step.kind === "offline" || step.kind === "online") {
      client.offline = step.kind === "offline";
      if (!client.offline) window.dispatchEvent(new Event("online"));
    } else if (step.kind === "lose") {
      client.loseReplies += 1;
    } else if (step.kind === "refresh") {
      void state.refresh();
    } else if (step.kind === "hide") {
      window.dispatchEvent(new Event("pagehide"));
    }
  }

  for (const { client } of tabs) {
    client.offline = false;
    client.loseReplies = 0;
  }
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  for (const { store } of tabs) void store.getState().refresh();
  await vi.advanceTimersByTimeAsync(60_000);

  for (const { store } of tabs) {
    const state = store.getState();
    expect(state.saveState).toBe("saved");
    expect(state.graph).toEqual(server.graph);
    expect(state.revision).toBe(server.revision);
  }
  expect(answered).toBe(reversals.length);
  expect(vi.getTimerCount()).toBe(0);

  const summaries = server.log.map(({ summary }) => summary);
  const removed = new Set(
    server.log.flatMap(({ operations }) => operations.flatMap((op) => (op.op === "removeNode" ? [op.id] : []))),
  );
  for (const { name, by, node, mark, added } of edits) {
    // Saved, or said to be lost. Never neither.
    const saved = summaries.includes(name);
    const notices = tabs[by]!.notices.join();
    expect(saved || notices.includes(`“${name}”`) || notices.includes(" more"), `${name} vanished`).toBe(true);
    if (!saved) continue;
    const last = summaries.findLast((summary) => summary === name || summary.endsWith(`: ${name}`))!;
    const undone = last.startsWith("Undo: ");
    const kept = server.graph.nodes.get(node);
    if (added && !removed.has(node)) expect(!!kept, `${name} after ${last}`).toBe(!undone);
    // Not checked once the node has been removed: a removal that did not know of the mark cannot put it back.
    if (mark && kept && !removed.has(node)) {
      const key = `k${name.slice("edit ".length)}`;
      expect(key in kept.properties, `${name} after ${last}`).toBe(!undone);
    }
  }

  for (const { store } of tabs) store.dispose();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("two tabs on one model", () => {
  it("end up showing what the server has, with no edit silently lost", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(command, { minLength: 1, maxLength: 80, size: "max" }),
        fc.array(fc.constantFrom(0, 1, 5, 50, 500), { minLength: 1, maxLength: 8 }),
        run,
      ),
      { numRuns: 300 },
    );
  }, 60_000);
});
