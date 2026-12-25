import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { applyBatch, emptyGraph } from "@strata/core";
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { focusAfter } from "./focus.ts";

const drawn = (name: string, type: string, x: number): Node => ({ id: name, type, position: { x, y: 0 }, data: {} });

describe("where the keyboard goes when cards are gone", () => {
  const result = applyBatch(emptyGraph("Yard"), [addNode(1), addNode(2), addEdge(9, 1, 2)]);
  const graph = result.ok ? result.graph : emptyGraph("Yard");

  it.each(["standIn", "more"])("is never a %s card, near and connected as it may be", (type) => {
    const cards = [drawn(id(1), "card", 0), drawn(id(2), type, 10), drawn(id(3), "card", 900)];

    expect(focusAfter(graph, [id(1)], cards)).toBe(id(3));
  });
});
