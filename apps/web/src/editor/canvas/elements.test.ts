import { layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { boxesOf, cardsOf, linesOf } from "./elements.ts";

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
// What is kept goes by this, of which each model open has its own.
const model = {};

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
    const lines = linesOf(graph, view, nothing, model);

    expect(linesOf(graphOf(a, { ...b, x: 648 }), view, { ...nothing, edges: new Set() }, model)).toBe(lines);
  });

  it("says anew what a line says once a card is called otherwise", () => {
    const lines = linesOf(graph, view, nothing, model);

    const renamed = linesOf(graphOf(a, { ...b, name: "Books" }), view, nothing, model);

    expect(renamed).not.toBe(lines);
    expect(renamed[0]!.ariaLabel).toContain("Books");
  });

  it("says anew what a line says of a card renamed while another model was open", () => {
    const other = { ...graphOf(node("c", "Crate", 0)), edges: new Map<string, GraphEdge>() };
    linesOf(graph, view, nothing, model);
    linesOf(other, layerView(other, null), nothing, {});

    const renamed = linesOf(graphOf(a, { ...b, name: "Books" }), view, nothing, model);

    expect(renamed[0]!.ariaLabel).toContain("Books");
  });

  it("makes the lines anew when one is selected", () => {
    const lines = linesOf(graph, view, nothing, model);

    const picked = linesOf(graph, view, { ...nothing, edges: new Set(["e"]) }, model);

    expect(picked).not.toBe(lines);
    expect(picked[0]!.selected).toBe(true);
  });

  it("marks, but does not select, a line that has only some of its connections picked", () => {
    // Two into b, which the layer draws as one line.
    const inner = ["c", "d"].map((id): GraphNode => ({ ...node(id, id, 0), parentId: "b" }));
    const into = [{ ...edge, targetId: "c" }, { ...edge, id: "f", targetId: "d" }];
    const both = { ...graphOf(a, b, ...inner), edges: new Map(into.map((each) => [each.id, each])) };
    const view = layerView(both, null);
    const own = {};

    const [held] = linesOf(both, view, { ...nothing, edges: new Set(["f"]) }, own);
    const [all] = linesOf(both, view, { ...nothing, edges: new Set(["e", "f"]) }, own);
    const [none] = linesOf(both, view, nothing, own);

    expect([held!.data!.holds, held!.selected]).toEqual([true, false]);
    expect([all!.data!.holds, all!.selected]).toEqual([false, true]);
    expect([none!.data!.holds, none!.selected]).toEqual([false, false]);
  });
});

describe("what a card is called", () => {
  const described = { ...node("a", "Web", 0), description: "Serves\nthe pages." };
  const label = (drawn: GraphNode) =>
    cardsOf(layerView({ ...graphOf(drawn), edges: new Map() }, null), {
      selection: nothing,
      places: new Map(),
      listing: null,
      looking: null,
      outsideInside: new Map(),
      standIns: new Map(),
      open: undefined,
      moving: new Map(),
      naming: null,
      onlySelectedDrag: false,
    })[0]!.ariaLabel;

  it("takes in the description where the card is tall enough to show it", () => {
    expect(label({ ...described, height: 98 })).toBe("Web. Serves the pages.");
  });

  it("leaves it out on a card of the default height", () => {
    expect(label(described)).toBe("Web");
  });
});
