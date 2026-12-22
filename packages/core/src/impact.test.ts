import { describe, expect, it } from "vitest";
import { addEdge, addNode, id } from "./testFixtures.ts";
import { applyBatch, deletionImpact, emptyGraph } from "./index.ts";
import type { Graph } from "./index.ts";

// 1 holds 2, which holds 3. 4 and 5 stand alone.
function shop(): Graph {
  const result = applyBatch(emptyGraph("Shop"), [
    addNode(1),
    addNode(2, { parentId: id(1) }),
    addNode(3, { parentId: id(2) }),
    addNode(4),
    addNode(5),
    addEdge(6, 1, 4),
    addEdge(7, 2, 3),
    addEdge(8, 3, 4),
    addEdge(9, 4, 5),
    addEdge(10, 5, 5),
  ]);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

describe("deletionImpact", () => {
  it("counts contents at any depth and every attached edge once", () => {
    expect(deletionImpact(shop(), [id(1)])).toEqual({ containedNodes: 2, edges: 3 });
  });

  it("does not count selected nodes as contained", () => {
    expect(deletionImpact(shop(), [id(1), id(2), id(4)])).toEqual({ containedNodes: 1, edges: 4 });
  });

  it("counts a self-edge once", () => {
    expect(deletionImpact(shop(), [id(5)])).toEqual({ containedNodes: 0, edges: 2 });
  });

  it("ignores repeated and unknown ids", () => {
    expect(deletionImpact(shop(), [id(2), id(2), id(99)])).toEqual({ containedNodes: 1, edges: 2 });
    expect(deletionImpact(shop(), [])).toEqual({ containedNodes: 0, edges: 0 });
  });
});
