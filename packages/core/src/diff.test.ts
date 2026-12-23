import { describe, expect, it } from "vitest";
import { addEdge, addNode, applied, id } from "./testFixtures.ts";
import { diffGraphs, emptyGraph } from "./index.ts";
import type { Graph, Operation } from "./index.ts";

const build = (...operations: Operation[]): Graph => applied(emptyGraph("Shop"), operations).graph;
const changed = (graph: Graph, ...operations: Operation[]) => applied(graph, operations).graph;

/** The diff of two graphs, having checked that it makes one of the other. */
function diff(before: Graph, after: Graph): Operation[] {
  const operations = diffGraphs(before, after);
  expect(applied(before, operations).graph).toEqual(after);
  return operations;
}

describe("diffGraphs", () => {
  it("is empty for a graph and itself", () => {
    const graph = build(addNode(1), addNode(2), addEdge(11, 1, 2));
    expect(diff(graph, graph)).toEqual([]);
  });

  it("sets only the fields and properties that differ", () => {
    const before = build(addNode(1, { properties: { a: { kind: "text", value: "x" }, b: { kind: "number", value: 1 } } }));
    const after = changed(before, { op: "updateNode", id: id(1), set: { name: "Vault" }, properties: { b: null } });
    expect(diff(before, after)).toEqual([{ op: "updateNode", id: id(1), set: { name: "Vault" }, properties: { b: null } }]);
  });

  it("swaps a container and what is in it", () => {
    const before = build(addNode(1), addNode(2, { parentId: id(1) }), addNode(3, { parentId: id(2) }));
    const after = changed(
      before,
      { op: "updateNode", id: id(2), set: { parentId: null } },
      { op: "updateNode", id: id(1), set: { parentId: id(3) } },
    );
    expect(diff(before, after)).toHaveLength(2);
  });

  it("moves a node out before its container is removed", () => {
    const before = build(addNode(1), addNode(2, { parentId: id(1) }), addNode(3, { parentId: id(1) }), addEdge(11, 2, 3));
    const after = changed(before, { op: "updateNode", id: id(2), set: { parentId: null } }, { op: "removeNode", id: id(1) });
    expect(diff(before, after)).toEqual([
      { op: "updateNode", id: id(2), set: { parentId: null } },
      { op: "removeNode", id: id(1) },
    ]);
  });

  it("removes only the outermost of what goes, and no connection that goes with it", () => {
    const before = build(addNode(1), addNode(2, { parentId: id(1) }), addNode(3), addEdge(11, 2, 3), addEdge(12, 3, 3));
    const after = changed(before, { op: "removeEdge", id: id(12) }, { op: "removeNode", id: id(1) });
    expect(diff(before, after)).toEqual([
      { op: "removeEdge", id: id(12) },
      { op: "removeNode", id: id(1) },
    ]);
  });

  it("moves a connection's end away before the node it was on is removed", () => {
    const before = build(addNode(1), addNode(2), addNode(3), addEdge(11, 1, 2));
    const after = changed(before, { op: "updateEdge", id: id(11), set: { sourceId: id(3) } }, { op: "removeNode", id: id(1) });
    expect(diff(before, after).map(({ op }) => op)).toEqual(["updateEdge", "removeNode"]);
  });

  it("sets the model's name and description", () => {
    const before = build(addNode(1));
    const after = changed(before, { op: "updateModel", set: { description: "Notes" } });
    expect(diff(before, after)).toEqual([{ op: "updateModel", set: { description: "Notes" } }]);
  });
});
