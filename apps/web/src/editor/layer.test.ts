import { applyBatch, emptyGraph, layerView } from "@strata/core";
import type { Graph, LayerView, Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { linesOf } from "./canvas/elements.ts";
import { viewOf } from "./layer.ts";

function apply(graph: Graph, ...operations: Operation[]): Graph {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
const named = (n: number) => `Feed ${String(n).padStart(3, "0")}`;

// 1 is open and holds 2. The feeds, from 100 on, are at the top, and each but the last leads into 2.
const twelve = apply(
  emptyGraph("Depot"),
  addNode(1),
  addNode(2, { parentId: id(1) }),
  ...range(100, 13).map((n) => addNode(n, { name: named(n) })),
  ...range(100, 12).map((n) => addEdge(1000 + n, n, 2)),
);
const thirteenth = addEdge(1112, 112, 2);
const none: ReadonlySet<string> = new Set();
const nothing = { nodes: new Set<string>(), edges: new Set<string>() };

const folded = (view: LayerView) => view.more.map((card) => card.nodes.map(({ name }) => name));

/** What is on the canvas, as it is kept from change to change, and as it is worked out from nothing. */
function drawn(graph: Graph, hidden: ReadonlySet<string>, model: object) {
  const said = (view: LayerView, by: object) =>
    linesOf(graph, view, nothing, by)
      .map((line) => `${line.id} ${line.source}>${line.target} ${line.ariaLabel}`)
      .sort();
  const kept = viewOf(graph, id(1), hidden);
  const anew = layerView(graph, id(1), hidden);
  return {
    kept: { folded: folded(kept), standIns: kept.standIns.map(({ name }) => name).sort(), said: said(kept, model) },
    anew: { folded: folded(anew), standIns: anew.standIns.map(({ name }) => name).sort(), said: said(anew, {}) },
  };
}

describe("what is left out, through changes", () => {
  const model = {};
  function check(graph: Graph, hidden = none) {
    const { kept, anew } = drawn(graph, hidden, model);
    expect(kept).toEqual(anew);
    return anew;
  }

  it("is folded when the 13th comes and shown again when it goes", () => {
    expect(check(twelve).folded).toEqual([]);
    const more = apply(twelve, thirteenth);
    expect(check(more).folded).toEqual([[named(111), named(112)]]);
    // As an undo does.
    expect(check(apply(more, { op: "removeEdge", id: id(1112) })).folded).toEqual([]);
  });

  it("says how many a card stands for as that changes", () => {
    const more = apply(twelve, thirteenth, addNode(113, { name: named(113) }));
    check(more);
    const grown = apply(more, addEdge(1113, 113, 2), addEdge(1200, 112, 2), addEdge(1201, 113, 2));

    expect(check(grown).said).toContainEqual(expect.stringContaining("from 3 more to"));
    expect(check(more).said).toContainEqual(expect.stringContaining("from 2 more to"));
  });

  it("follows the order of the most connected", () => {
    const more = apply(twelve, thirteenth);
    check(more);
    expect(check(apply(more, addEdge(1200, 112, 2))).folded).toEqual([[named(110), named(111)]]);
  });

  it("follows a rename between equals, which changes no connection", () => {
    const more = apply(twelve, thirteenth);
    check(more);
    expect(check(apply(more, { op: "updateNode", id: id(100), set: { name: "Zulu" } })).folded).toEqual([
      [named(112), "Zulu"],
    ]);
    expect(check(more).folded).toEqual([[named(111), named(112)]]);
  });

  it("follows a type being hidden and shown", () => {
    const typed = apply(twelve, addEdge(1112, 112, 2, { type: "spare" }));
    expect(check(typed).folded).toHaveLength(1);
    expect(check(typed, new Set(["spare"])).folded).toEqual([]);
    expect(check(typed).folded).toHaveLength(1);
  });

  it("keeps the view, and its lines, while cards only move", () => {
    const more = apply(twelve, thirteenth);
    const view = viewOf(more, id(1), none);

    // As the store has it, which keeps the connections it had.
    const shifted = apply(more, { op: "updateNode", id: id(112), set: { x: 640 } });
    const moved = viewOf({ ...shifted, edges: more.edges }, id(1), none);

    expect(moved.lines).toBe(view.lines);
    expect(moved.more[0]!.nodes[1]!.x).toBe(640);
  });
});
