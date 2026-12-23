// What the tests of the editor's store share: made-up things, and tabs on a fake server with fake timers.
import type { GraphEdge, GraphNode, Operation } from "@strata/core";
import { afterEach, beforeEach, vi } from "vitest";
import { randomId } from "../lib/randomId.ts";
import { modelServer } from "./fakeModelServer.ts";
import { createEditorStore } from "./store.ts";
import type { EditorStore } from "./store.ts";

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const node = (n: number, fields: Partial<GraphNode> = {}): GraphNode => ({
  id: id(n),
  parentId: null,
  type: "service",
  name: `Node ${n}`,
  description: "",
  properties: {},
  x: n * 10,
  y: n * 20,
  width: 184,
  height: 64,
  ...fields,
});
export const edge = (n: number, source: number, target: number): GraphEdge => ({
  id: id(n),
  sourceId: id(source),
  targetId: id(target),
  type: "",
  name: "",
  color: null,
  pattern: null,
  properties: {},
});
export const addNode = (n: number, fields?: Partial<GraphNode>): Operation => ({ op: "addNode", node: node(n, fields) });
export const addEdge = (n: number, source: number, target: number): Operation => ({
  op: "addEdge",
  edge: edge(n, source, target),
});
export const rename = (n: number, name: string): Operation => ({ op: "updateNode", id: id(n), set: { name } });

export const describeAs = (n: number, description: string): Operation => ({
  op: "updateNode",
  id: id(n),
  set: { description },
});

export const stores: EditorStore[] = [];
export let server: ReturnType<typeof modelServer>;

/** A tab with the model open. */
export function open() {
  const tab = server.client();
  const notices: string[] = [];
  const store = createEditorStore(server.document(), tab.api, (message) => notices.push(message));
  stores.push(store);
  return {
    tab,
    notices,
    store,
    get state() {
      return store.getState();
    },
    name: (n: number) => store.getState().graph.nodes.get(id(n))?.name,
  };
}

export const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** Puts something in the model before any tab opens it, or writes to it as another would. */
export const seed = (...operations: Operation[]) =>
  server.change({ batchId: randomId(), sessionId: id(999), summary: "Seed", operations });

beforeEach(() => {
  vi.useFakeTimers();
  server = modelServer();
});

afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.useRealTimers();
});
