import type { Graph, GraphEdge } from "@strata/core";
import { describe, expect, it } from "vitest";
import { keepIdentity } from "./graph.ts";
import { edge } from "./storeTesting.ts";

const graphWith = (connection: GraphEdge): Graph => ({
  name: "",
  description: "",
  nodes: new Map(),
  edges: new Map([[connection.id, connection]]),
});

describe("keeping what has not changed", () => {
  it("takes a color or pattern that a record gains for a change", () => {
    // As a copy kept from before connections had them.
    const { color, pattern, ...older } = edge(1, 2, 3);
    const before = graphWith(older as GraphEdge);

    for (const gained of [{ color: "teal" as const }, { pattern: "dashed" as const }]) {
      const next = graphWith({ ...(older as GraphEdge), ...gained });

      expect(keepIdentity(before, next).edges.get(edge(1, 2, 3).id)).toBe(next.edges.get(edge(1, 2, 3).id));
    }
    expect([color, pattern]).toEqual([null, null]);
  });

  it("is the same record when nothing differs", () => {
    const before = graphWith(edge(1, 2, 3));

    expect(keepIdentity(before, graphWith(edge(1, 2, 3)))).toBe(before);
  });
});
