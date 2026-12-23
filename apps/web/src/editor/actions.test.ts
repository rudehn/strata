import { applyBatch, emptyGraph } from "@strata/core";
import type { Graph, Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { addNode as addCard, deletionOf } from "./actions.ts";
import { modelServer } from "./fakeModelServer.ts";
import { createEditorStore } from "./store.ts";

function graph(...operations: Operation[]): Graph {
  const result = applyBatch(emptyGraph("Shop"), operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const select = (nodes: number[], edges: number[] = []) => ({ nodes: new Set(nodes.map(id)), edges: new Set(edges.map(id)) });

describe("what deleting the selection does", () => {
  // Node 2 is inside node 1, and node 3 inside node 2; node 4 is apart, and joined to node 2.
  const nested = graph(
    addNode(1, { name: "Shop" }),
    addNode(2, { parentId: id(1) }),
    addNode(3, { parentId: id(2) }),
    addNode(4),
    addEdge(10, 4, 2),
  );

  it("removes what is inside a selected node once only, and says how much goes with it", () => {
    const deletion = deletionOf(nested, select([3, 1, 2]))!;

    expect(deletion.operations).toEqual([{ op: "removeNode", id: id(1) }]);
    expect(deletion.question).toBe("Delete Shop? 2 nodes inside and 1 connection go with it.");
    expect(applyBatch(nested, deletion.operations).ok).toBe(true);
  });

  it("asks nothing when only what is selected goes", () => {
    const pair = graph(addNode(1), addNode(2), addEdge(10, 1, 2));

    expect(deletionOf(pair, select([1, 2], [10]))).toMatchObject({ what: "2 nodes", question: undefined });
    expect(deletionOf(pair, select([], [10]))).toMatchObject({ what: "connection", question: undefined });
  });

  it("speaks of several nodes as them", () => {
    const three = graph(addNode(1), addNode(2), addNode(3), addEdge(10, 1, 3), addEdge(11, 2, 3));

    expect(deletionOf(three, select([1, 2]))!.question).toBe("Delete 2 nodes? 2 connections go with them.");
  });

  it("is nothing when nothing that is there is selected", () => {
    expect(deletionOf(nested, select([9], [99]))).toBeUndefined();
  });
});

describe("adding a node", () => {
  it("gives it no type, which only the person knows", () => {
    const server = modelServer();
    const store = createEditorStore(server.document(), server.client().api, () => {});

    const added = addCard(store, null, { x: 0, y: 0 })!;

    expect(store.getState().graph.nodes.get(added)).toMatchObject({ name: "New node", type: "" });
    store.dispose();
  });
});

describe("what deleting a combined line does", () => {
  const joined = graph(addNode(1), addNode(2), addEdge(10, 1, 2), addEdge(11, 1, 2));
  const line = (...edges: number[]) => ({
    id: "line",
    sourceId: id(1),
    targetId: id(2),
    edges: edges.map((n) => joined.edges.get(id(n))!),
  });

  it("asks first when it stands for several, and not for one of them alone", () => {
    expect(deletionOf(joined, select([], [10, 11]), [line(10, 11)])).toMatchObject({
      what: "2 connections",
      question: "Delete 2 connections? They are drawn as one line here.",
    });
    expect(deletionOf(joined, select([], [10]), [line(10, 11)])!.question).toBeUndefined();
  });
});
