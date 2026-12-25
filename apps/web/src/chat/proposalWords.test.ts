import { applyBatch, emptyGraph, extendProposal, standingOf } from "@strata/core";
import type { Graph, Operation } from "@strata/core";
import { describe, expect, it } from "vitest";
import { addEdge, addNode, edge, id } from "../editor/storeTesting.ts";
import { changedOf, summaryOf } from "./proposalWords.ts";

function changed(graph: Graph, operations: Operation[]): Graph {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}
const build = (...operations: Operation[]) => changed(emptyGraph("Shop"), operations);

const shop = build(
  addNode(1, { name: "Rack" }),
  addNode(2, { name: "Disk", parentId: id(1) }),
  addNode(3, { name: "Server" }),
  addEdge(11, 2, 3),
);

function proposed(operations: Operation[], graph = shop) {
  const made = extendProposal(graph, null, operations);
  if (!made.ok || !made.proposal) throw new Error("No proposal.");
  return made;
}
const lines = (operations: Operation[]) => summaryOf(shop, proposed(operations).graph).layers.map((each) => each.text);
const rename = (n: number, name: string): Operation => ({ op: "updateNode", id: id(n), set: { name } });
const remove = (n: number): Operation => ({ op: "removeNode", id: id(n) });

describe("what a proposal would do, in a line for each layer", () => {
  it("counts nodes and connections together by what becomes of them", () => {
    expect(lines([addNode(4), addNode(5, { parentId: id(1) }), addNode(6, { parentId: id(1) }), { op: "addEdge", edge: edge(12, 5, 6) }])).toEqual([
      "At the top: 1 node added",
      "In Rack: 2 nodes and 1 connection added",
    ]);
  });

  it("names each thing done, and a layer by its whole way", () => {
    expect(
      lines([addNode(4, { parentId: id(2) }), rename(3, "Host"), { op: "updateNode", id: id(1), set: { x: 500 } }]),
    ).toEqual(["At the top: 1 node changed, 1 node moved", "In Rack / Disk: 1 node added"]);
  });

  it("names a layer far down by the last two of its way", () => {
    expect(lines([addNode(4, { parentId: id(2) }), addNode(5, { parentId: id(4), name: "Sector" })])).toEqual([
      "In Rack / Disk: 1 node added",
      "In … / Disk / Node 4: 1 node added",
    ]);
  });

  it("counts what goes with everything inside, and says so in all when it is in more than one layer", () => {
    const summary = summaryOf(shop, proposed([remove(1)]).graph);

    expect(summary.layers.map((each) => each.text)).toEqual(["At the top: 1 node removed", "In Rack: 1 node and 1 connection removed"]);
    expect(summary.goes).toBe("2 nodes and 1 connection would be removed in all, with everything inside.");
    expect(summaryOf(shop, proposed([{ op: "removeEdge", id: id(11) }]).graph).goes).toBeUndefined();
  });

  it("says what would become of the model's own name and description", () => {
    const summary = summaryOf(shop, proposed([{ op: "updateModel", set: { name: "Store", description: "Notes" } }]).graph);

    expect(summary.layers).toEqual([]);
    expect(summary.model).toBe("The model: renamed to “Store”, and its description changed");
    expect(summaryOf(shop, proposed([{ op: "updateModel", set: { description: "Notes" } }]).graph).model).toBe(
      "The model: description changed",
    );
  });

  it("knows which cards of a layer to bring into view", () => {
    const summary = summaryOf(shop, proposed([addNode(4), rename(2, "Vault"), remove(3)]).graph);
    const of = new Map(summary.layers.map(({ layer, ids }) => [layer, [...ids].sort()]));

    expect(of.get(id(1))).toEqual([id(2), id(3)]);
    // With the ends of the connection that goes, which is counted in the layer of its source.
    expect(of.get(null)).toEqual([id(3), id(4)]);
  });
});

describe("what has changed since a proposal was made", () => {
  const since = (operations: Operation[], meanwhile: Operation[]) => {
    const { proposal } = proposed(operations);
    const now = changed(shop, meanwhile);
    const standing = standingOf(now, proposal!);
    if (standing.state !== "changed") throw new Error(standing.state);
    return changedOf(now, standing.changes).map((each) => each.text);
  };

  it("says for each thing which of it, in plain words", () => {
    const moveAndName: Operation = { op: "updateNode", id: id(2), set: { name: "Vault", x: 5, y: 5 }, properties: { size: { kind: "number", value: 2 } } };
    const theirs: Operation = { op: "updateNode", id: id(2), set: { name: "Tape", x: 7, y: 7 }, properties: { size: { kind: "number", value: 3 } } };

    expect(since([moveAndName], [theirs])).toEqual(["Tape: name, place and size"]);
  });

  it("says of what would go that it, or something in or on it, is not as it was", () => {
    expect(since([remove(1)], [addNode(4, { parentId: id(1) })])).toEqual(["Rack, which would be removed: it or something in it has changed"]);
    expect(since([{ op: "removeEdge", id: id(11) }], [{ op: "updateEdge", id: id(11), set: { name: "copies" } }])).toEqual([
      "copies, which would be removed: it has changed",
    ]);
  });

  it("names a connection without a name by its ends, and the model as the model", () => {
    expect(
      since(
        [{ op: "updateEdge", id: id(11), set: { type: "cable" } }, { op: "updateModel", set: { description: "A" } }],
        [{ op: "updateEdge", id: id(11), set: { type: "fibre" } }, { op: "updateModel", set: { description: "B" } }],
      ),
    ).toEqual(["The model: description", "Disk to Server: type"]);
  });
});
