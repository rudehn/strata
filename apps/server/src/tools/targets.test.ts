// The design's target: each reading tool answers in under 200 ms in a model of 10,000 nodes and 20,000 connections.
import { extendProposal } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, Operation, Proposal } from "@strata/core";
import { beforeAll, describe, expect, it } from "vitest";
import { edge, fullId, node, short, workbench } from "./testing.ts";

const NODES = 10_000;

/** 20 sites, each with 24 rooms, and the rest of the nodes spread over the rooms, but for 500 in the first. */
function large(): Graph {
  const nodes: GraphNode[] = [];
  for (let n = 1; n <= NODES; n += 1) {
    const parent = n <= 20 ? null : n <= 500 ? ((n - 21) % 20) + 1 : n <= 1000 ? 21 : 22 + ((n - 1001) % 479);
    nodes.push(
      node(n, `Item ${n}`, {
        parentId: parent === null ? null : fullId(parent),
        type: ["server", "disk", "service", "switch"][n % 4]!,
        description: n % 10 === 0 ? "Holds some of the orders." : "",
        properties: { ip: { kind: "text", value: `10.${n % 7}.${n % 250}.${n % 200}` } },
        x: (n % 25) * 248,
        y: Math.floor(n / 25) * 96,
      }),
    );
  }
  const edges: GraphEdge[] = [];
  for (let n = 1; n <= 2 * NODES; n += 1) {
    edges.push(edge(100_000 + n, ((n * 7) % NODES) + 1, ((n * 131) % NODES) + 1, { type: n % 3 ? "calls" : "" }));
  }
  return {
    name: "Large",
    description: "",
    nodes: new Map(nodes.map((each) => [each.id, each])),
    edges: new Map(edges.map((each) => [each.id, each])),
  };
}

/** As testFixtures' quickest, for what answers later: the processor time of the quickest of five runs. */
async function quickest(run: () => Promise<unknown>): Promise<number> {
  const times: number[] = [];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const before = process.cpuUsage();
    await run();
    const { user, system } = process.cpuUsage(before);
    times.push((user + system) / 1000);
  }
  return Math.min(...times);
}

function proposalOn(graph: Graph, operations: Operation[]): Proposal {
  const result = extendProposal(graph, null, operations);
  if (!result.ok || !result.proposal) throw new Error("No proposal.");
  return result.proposal;
}

const fiveHundred = (): Operation[] =>
  Array.from({ length: 250 }, (_, n): Operation[] => [
    { op: "addNode", node: node(20_000 + n, `New ${n}`, { parentId: fullId(21), x: n * 248, y: -96 }) },
    { op: "updateNode", id: fullId(1001 + n), set: { name: `Renamed ${n}` } },
  ]).flat();

const CALLS: [string, string, object][] = [
  ["describe_model", "describe_model", {}],
  ["open_layer at the top", "open_layer", { node: null }],
  ["open_layer of a site", "open_layer", { node: short(1) }],
  ["open_layer of the fullest room", "open_layer", { node: short(21) }],
  ["search for a word that many hold", "search", { text: "item", limit: 100 }],
  ["search in one node by type", "search", { text: "orders", type: "server", inside: short(2) }],
  // Four sites and four rooms of each, which both proposals leave in place.
  [
    "read of 20 nodes",
    "read",
    { ids: [0, 20, 40, 60, 80].flatMap((n) => [1, 2, 3, 4].map((site) => short(n + site))) },
  ],
];

let graph: Graph;
beforeAll(() => {
  graph = large();
});

// Each message makes a workspace of its own, which works out how the proposal stands and every short id once.
it("answers the first call of a message within 200 ms, with a proposal of 500 operations", async () => {
  const proposal = proposalOn(graph, fiveHundred());
  const first = () => workbench(graph, proposal).call("open_layer", { node: short(21) });

  expect(await quickest(first)).toBeLessThan(200);
});

describe.each([
  [
    "a proposal of 500 operations",
    fiveHundred,
  ],
  [
    "a proposal that removes most of the model",
    (): Operation[] => Array.from({ length: 16 }, (_, n) => ({ op: "removeNode", id: fullId(n + 5) })),
  ],
])("with %s", (_, operations) => {
  it.each(CALLS)("answers %s within 200 ms", async (_, name, input) => {
    const bench = workbench(graph, proposalOn(graph, operations()));
    // The first call works out how the proposal stands, and each node's short id.
    await bench.call("describe_model");

    expect(await quickest(() => bench.call(name, input))).toBeLessThan(200);
  });
});
