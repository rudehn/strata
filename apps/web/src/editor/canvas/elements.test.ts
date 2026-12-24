import { layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { boxesOf, linesOf } from "./elements.ts";

const node = (id: string, name: string, x: number): GraphNode =>
  ({ id, parentId: null, type: "", name, description: "", properties: {}, x, y: 0, width: 184, height: 64 });
const edge: GraphEdge = { id: "e", sourceId: "a", targetId: "b", type: "", name: "reads", color: null, pattern: null, properties: {} };
const graphOf = (...nodes: GraphNode[]): Graph => ({
  name: "",
  description: "",
  nodes: new Map(nodes.map((each) => [each.id, each])),
  edges: new Map([[edge.id, edge]]),
});
const nothing = { nodes: new Set<string>(), edges: new Set<string>() };

describe("what an edit does not change is kept", () => {
  const [a, b] = [node("a", "Web", 0), node("b", "Ledger", 640)];
  const graph = graphOf(a, b);
  const view = layerView(graph, null);

  it("has the same box for a card that has not moved", () => {
    const before = boxesOf([a, b], new Map());

    const after = boxesOf([a, { ...b, x: 648 }], new Map());

    expect(after.get("a")).toBe(before.get("a"));
    expect(after.get("b")).toMatchObject({ x: 648 });
  });

  it("has the same lines while a card only moves", () => {
    const lines = linesOf(graph, view, nothing);

    expect(linesOf(graphOf(a, { ...b, x: 648 }), view, { ...nothing, edges: new Set() })).toBe(lines);
  });

  it("says anew what a line says once a card is called otherwise", () => {
    const lines = linesOf(graph, view, nothing);

    const renamed = linesOf(graphOf(a, { ...b, name: "Books" }), view, nothing);

    expect(renamed).not.toBe(lines);
    expect(renamed[0]!.ariaLabel).toContain("Books");
  });

  it("makes the lines anew when one is selected", () => {
    const lines = linesOf(graph, view, nothing);

    const picked = linesOf(graph, view, { ...nothing, edges: new Set(["e"]) });

    expect(picked).not.toBe(lines);
    expect(picked[0]!.selected).toBe(true);
  });
});
