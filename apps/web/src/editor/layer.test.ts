import { applyBatch, emptyGraph, layerView } from "@strata/core";
import type { Graph, LayerView, Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { keptEdges, linesOf } from "./canvas/elements.ts";
import { createMemory, graphFor, leftBehind, pathThrough, sameSelection, stillThere, targetOf, viewOf } from "./layer.ts";
import type { Step } from "./layer.ts";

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

  it("says how many a card stands for, on every line of it, as that changes", () => {
    // Two lines from the card: to 2 and to 3. Those shown have the most.
    const two = apply(
      twelve,
      addNode(3, { parentId: id(1) }),
      ...range(100, 11).flatMap((n) => [addEdge(2000 + n, n, 3), addEdge(3000 + n, n, 3)]),
      addNode(113, { name: named(113) }),
      addEdge(1112, 112, 2),
      addEdge(3111, 111, 3),
      addEdge(3112, 112, 3),
    );
    // Only what is kept is asked: working it out anew would write over what was kept of each line's words.
    const model = {};
    const saying = (graph: Graph, words: string) =>
      linesOf(graph, viewOf(graph, id(1), none), nothing, model).filter((line) => line.ariaLabel!.includes(words));
    expect(saying(two, "from 2 more to")).toHaveLength(2);
    // A third behind the card, which only the line to 2 takes in: the other is as it was.
    const three = apply(two, addEdge(1113, 113, 2));

    expect(saying(three, "from 3 more to")).toHaveLength(2);
    expect(saying(two, "from 2 more to")).toHaveLength(2);
  });

  it("follows the order of the most connected", () => {
    const more = apply(twelve, thirteenth);
    check(more);
    expect(check(apply(more, addEdge(1200, 112, 2))).folded).toEqual([[named(110), named(111)]]);
  });

  it("follows a rename between equals, which changes no connection", () => {
    const more = apply(twelve, thirteenth);
    // As the store has it, which keeps the connections it had.
    const renamed = (name: string) => ({
      ...apply(more, { op: "updateNode", id: id(100), set: { name } }),
      edges: more.edges,
    });
    check(more);
    expect(check(renamed("Zulu")).folded).toEqual([[named(112), "Zulu"]]);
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

describe("a marked line that another takes in", () => {
  // 3 holds 4, which leads to 2 inside the open node: the lines from the stand-in for 3 are combined.
  const base = apply(
    emptyGraph("Depot"),
    addNode(1),
    addNode(2, { parentId: id(1) }),
    addNode(3),
    addNode(4, { parentId: id(3) }),
    addEdge(9, 4, 2),
  );
  const view = (graph: Graph) => layerView(graph, id(1));
  const one = view(base);
  const two = view(apply(base, addEdge(10, 4, 2)));
  const three = view(apply(base, addEdge(10, 4, 2), addEdge(11, 4, 2)));

  const picked = (...edges: number[]) => ({ nodes: new Set<string>(), edges: new Set(edges.map((n) => id(n))) });

  it("is let go whole, so that nothing is selected that is not seen to be", () => {
    expect(keptEdges(two, three, picked(9, 10))).toEqual([]);
    expect(keptEdges(one, two, { ...picked(9), nodes: new Set([id(2)]) })).toEqual([]);
  });

  it("is kept when its one connection is all that is selected, which the panel shows", () => {
    expect(keptEdges(one, two, picked(9))).toEqual([id(9)]);
  });

  it("stays selected as long as all of it is, and loses what is no longer drawn", () => {
    expect(keptEdges(two, two, picked(9, 10))).toEqual([id(9), id(10)]);
    expect(keptEdges(three, two, picked(9, 10, 11))).toEqual([id(9), id(10)]);
    expect(keptEdges(two, one, picked(10))).toEqual([]);
  });

  it("leaves be one of a line's connections that was gone to on its own", () => {
    expect(keptEdges(two, three, picked(9))).toEqual([id(9)]);
  });
});

describe("a layer with a proposal open", () => {
  // 1 holds 2, and 3 is beside 1. It is proposed to move 1 into 3, and to add 4 inside 2.
  const real = apply(emptyGraph("Depot"), addNode(1), addNode(2, { parentId: id(1) }), addNode(3));
  const proposed = apply(real, { op: "updateNode", id: id(1), set: { parentId: id(3) } }, addNode(4, { parentId: id(2) }));
  const ids = (nodes: readonly { id: string }[]) => nodes.map((node) => node.id);

  it("is read from the model where the model has it", () => {
    expect(graphFor(real, proposed, id(1))).toBe(real);
    expect(graphFor(real, proposed, null)).toBe(real);
    expect(graphFor(real, proposed, id(4))).toBe(proposed);
  });

  it("is where the model has it, also above one that is only proposed", () => {
    expect(ids(pathThrough(real, proposed, id(2)))).toEqual([id(1), id(2)]);
    expect(ids(pathThrough(real, proposed, id(4)))).toEqual([id(1), id(2), id(4)]);
    expect(leftBehind(real, id(4), null, proposed)).toEqual({ node: id(1) });
  });

  it("stands although it would be removed, and leads back to what is left once it has gone", () => {
    const without = apply(real, { op: "removeNode", id: id(1) });
    const memory = createMemory();

    expect(memory.standingLayer(real, id(2), without)).toBe(id(2));
    expect(memory.standingLayer(real, id(4), proposed)).toBe(id(4));
    expect(memory.standingLayer(real, id(4), real)).toBe(id(2));
  });
});

describe("a step of the history", () => {
  // 1 is open and holds 2 and 3; 4 is at the top, reaches 2, and 1 itself.
  const real = apply(
    emptyGraph("Depot"),
    addNode(1),
    addNode(2, { parentId: id(1) }),
    addNode(3, { parentId: id(1) }),
    addNode(4),
    addEdge(10, 2, 3),
    addEdge(11, 4, 2),
    addEdge(12, 4, 1),
  );
  const step: Step = {
    layer: id(1),
    selection: { nodes: new Set([id(2), id(3)]), edges: new Set([id(10), id(12)]) },
    looking: id(4),
    listing: "own",
    full: null,
    details: false,
    sought: id(10),
    scrolled: { about: id(2), top: 40 },
    viewport: { x: 1, y: 2, zoom: 1 },
  };

  it("is kept by its key, also for the model opened again", () => {
    createMemory().keepStep("a step", step);

    expect(createMemory().stepOf("a step")).toBe(step);
    expect(createMemory().stepOf("another")).toBeUndefined();
  });

  it("gives all of it while all is there", () => {
    expect(stillThere(layerView(real, id(1)), step)).toEqual({
      selection: step.selection,
      sought: id(10),
      looking: id(4),
      listing: "own",
    });
  });

  it("leaves out what has been deleted, moved away or lost its card since", () => {
    const now = apply(
      real,
      { op: "removeNode", id: id(3) },
      { op: "removeEdge", id: id(11) },
      { op: "removeEdge", id: id(12) },
    );

    expect(stillThere(layerView(now, id(1)), step)).toEqual({
      selection: { nodes: new Set([id(2)]), edges: new Set() },
      sought: null,
      looking: null,
      listing: null,
    });
  });

  it("selects a line whole that has gained a connection, so that none of it is deleted unseen", () => {
    // Two that lead from 4 into 2 are one line to its card.
    const two = apply(
      real,
      addNode(5, { parentId: id(2) }),
      addNode(6, { parentId: id(2) }),
      addEdge(20, 4, 5),
      addEdge(21, 4, 6),
    );
    const kept = { ...step, selection: { nodes: new Set<string>(), edges: new Set([id(20), id(21)]) } };
    const now = apply(two, addEdge(22, 4, 5));

    expect(stillThere(layerView(now, id(1)), kept).selection.edges).toEqual(new Set([id(20), id(21), id(22)]));
  });

  it("leaves alone a connection that is all that was selected, whose line stands for more", () => {
    const two = apply(
      real,
      addNode(5, { parentId: id(2) }),
      addNode(6, { parentId: id(2) }),
      addEdge(20, 4, 5),
      addEdge(21, 4, 6),
    );
    const kept = { ...step, selection: { nodes: new Set<string>(), edges: new Set([id(20)]) } };

    expect(stillThere(layerView(two, id(1)), kept).selection.edges).toEqual(new Set([id(20)]));
  });

  it("is where one already is only with the same selected, and is brought into view by one of it", () => {
    expect(sameSelection(step.selection, { nodes: new Set([id(3), id(2)]), edges: new Set([id(12), id(10)]) })).toBe(true);
    expect(sameSelection(step.selection, { ...step.selection, edges: new Set([id(10)]) })).toBe(false);
    expect(targetOf(step.selection)).toEqual({ node: id(2), with: [id(3)] });
    expect(targetOf({ nodes: new Set(), edges: new Set([id(10)]) })).toEqual({ edge: id(10) });
    expect(targetOf(nothing)).toBeUndefined();
  });
});
