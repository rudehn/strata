// A made-up model of a bakery, and the tools on it without a database, for the tools' tests.
import { emptyGraph } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, Proposal } from "@strata/core";
import { applied } from "@strata/core/testFixtures";
import type { Tool } from "@strata/agent";
import type { ModelStore } from "../store/modelStore.ts";
import { strataTools } from "./index.ts";
import { createWorkspace } from "./workspace.ts";

// Ids that differ early, as random ones do, so that their first 8 characters name them.
export const short = (n: number): string => (0xa1b2c300 + n).toString(16);
export const fullId = (n: number): string => `${short(n)}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const node = (n: number, name: string, fields: Partial<GraphNode> = {}): GraphNode => ({
  id: fullId(n),
  parentId: null,
  type: "",
  name,
  description: "",
  properties: {},
  x: 0,
  y: 0,
  width: 184,
  height: 64,
  ...fields,
});

export const edge = (n: number, source: number, target: number, fields: Partial<GraphEdge> = {}): GraphEdge => ({
  id: fullId(n),
  sourceId: fullId(source),
  targetId: fullId(target),
  type: "",
  name: "",
  color: null,
  pattern: null,
  properties: {},
  ...fields,
});

export function graphOf(nodes: GraphNode[], edges: GraphEdge[] = [], name = "Bakery"): Graph {
  return applied(emptyGraph(name), [
    ...nodes.map((each) => ({ op: "addNode" as const, node: each })),
    ...edges.map((each) => ({ op: "addEdge" as const, edge: each })),
  ]).graph;
}

export const bakery = (): Graph =>
  graphOf(
    [
      node(1, "Shop", { type: "site" }),
      node(2, "Warehouse", { type: "site", x: 368 }),
      node(3, "Counter", { type: "room", parentId: fullId(1) }),
      node(4, "Till", {
        type: "device",
        parentId: fullId(3),
        properties: {
          ip: { kind: "text", value: "10.0.0.4" },
          bought: { kind: "date", value: "2025-03-01" },
          manual: { kind: "link", value: "https://example.com/till" },
          drawers: { kind: "number", value: 2 },
          insured: { kind: "boolean", value: true },
        },
      }),
      node(5, "Card reader", { type: "device", parentId: fullId(3), y: 128 }),
      node(6, "Office PC", { type: "computer", parentId: fullId(1), x: 368, description: "Keeps the books." }),
      node(7, "Stock server", { type: "computer", parentId: fullId(2), x: 80, y: 48 }),
    ],
    [
      edge(101, 4, 5, { type: "usb", name: "pays with" }),
      edge(102, 4, 7, { type: "network", name: "sends sales", color: "teal" }),
      edge(103, 6, 7, { type: "network" }),
      edge(104, 5, 6),
    ],
  );

/** The tools on a graph that is held in memory. `change` puts another in its place, as someone else's edit would. */
export function workbench(graph: Graph = bakery(), proposal: Proposal | null = null) {
  let current = { graph, revision: 1 };
  const told: { proposal: Proposal | null; revision: number }[] = [];
  const store: Pick<ModelStore, "read"> = { read: () => Promise.resolve(current) };
  const workspace = createWorkspace(store, fullId(900), proposal, (changed, revision) => {
    told.push({ proposal: changed, revision });
  });
  const tools = strataTools(workspace);
  const call = (name: string, input: unknown = {}) => callTool(tools, name, input);
  return {
    tools,
    call,
    /** A result's text as its lines. */
    lines: async (name: string, input?: unknown) => (await call(name, input)).text.split("\n"),
    told,
    proposal: () => told.at(-1)?.proposal ?? proposal,
    change(next: Graph) {
      current = { graph: next, revision: current.revision + 1 };
    },
    remove() {
      current = null as unknown as typeof current;
    },
  };
}

/** Calls a tool as the loop does: with the input as its schema gives it. */
export async function callTool(tools: readonly Tool[], name: string, input: unknown) {
  const tool = tools.find((each) => each.name === name)!;
  return tool.run(tool.input.parse(input), new AbortController().signal);
}
