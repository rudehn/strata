import { applyBatch, emptyGraph } from "@strata/core";
import { addNode, id } from "@strata/core/testFixtures";
import { expect, it } from "vitest";
import { positions } from "./positions.ts";

// Listing compares the same nodes over and over.
it("works out the way to a node once", () => {
  const result = applyBatch(emptyGraph("Shop"), [addNode(1, { x: 0, y: 100 }), addNode(2, { parentId: id(1), x: 8, y: 16 })]);
  if (!result.ok) throw new Error(result.error.message);
  const where = positions(result.graph);
  const inner = result.graph.nodes.get(id(2))!;

  expect(where(inner)).toEqual([
    { x: 0, y: 100 },
    { x: 8, y: 16 },
  ]);
  expect(where(inner)).toBe(where(inner));
});
