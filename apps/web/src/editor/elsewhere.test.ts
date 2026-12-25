import { applyBatch, emptyGraph } from "@strata/core";
import type { Graph, Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { changeElsewhere } from "./elsewhere.ts";

function apply(graph: Graph, ...operations: Operation[]): Graph {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

// 1 holds 2, which holds 3. 4 and 5 are at the top, and 5 holds 6. 3 is joined to 4.
const home = apply(
  emptyGraph("Home"),
  addNode(1),
  addNode(2, { parentId: id(1) }),
  addNode(3, { parentId: id(2) }),
  addNode(4),
  addNode(5),
  addNode(6, { parentId: id(5) }),
  addEdge(10, 3, 4),
);
const rename = (n: number) => ({ op: "updateNode" as const, id: id(n), set: { name: "Other" } });
const after = (...operations: Operation[]) => apply(home, ...operations);

describe("where a change is that a layer does not show", () => {
  it("is nowhere when nothing changed, or when something on screen did", () => {
    expect(changeElsewhere(home, home, null)).toBeNull();
    // A node of the layer, one that stands in for an outside node, the open node and its containers.
    expect(changeElsewhere(home, after(rename(4)), null)).toBeNull();
    expect(changeElsewhere(home, after(rename(4)), id(2))).toBeNull();
    expect(changeElsewhere(home, after(rename(1)), id(2))).toBeNull();
    // What a card says is inside it.
    expect(changeElsewhere(home, after(addNode(7, { parentId: id(5) })), null)).toBeNull();
    // Its first content too, as when an undo or a redo gives an empty node something to hold.
    expect(changeElsewhere(home, after(addNode(7, { parentId: id(4) })), null)).toBeNull();
    // A connection that is drawn, though to a deeper node.
    expect(changeElsewhere(home, after({ op: "removeEdge", id: id(10) }), null)).toBeNull();
    expect(changeElsewhere(home, after({ op: "updateModel", set: { name: "Flat" } }), id(2))).toBeNull();
  });

  it("is in the layer of a changed node, with the node selected", () => {
    expect(changeElsewhere(home, after(rename(3)), null)).toEqual({ layer: id(2), target: { node: id(3) } });
    expect(changeElsewhere(home, after(rename(6)), id(1))).toEqual({ layer: id(5), target: { node: id(6) } });
    // A move of what only stands in here changes nothing here.
    const moved = after({ op: "updateNode", id: id(4), set: { x: 400 } });
    expect(changeElsewhere(home, moved, id(2))).toEqual({ layer: null, target: { node: id(4) } });
  });

  it("is where a removed node was, or where a changed connection is seen", () => {
    expect(changeElsewhere(home, after({ op: "removeNode", id: id(6) }, addNode(7, { parentId: id(5) })), id(1))).toEqual(
      { layer: id(5), target: { node: id(7) } },
    );
    const deeper = apply(home, addNode(7, { parentId: id(6) }));
    expect(changeElsewhere(deeper, apply(deeper, { op: "removeNode", id: id(7) }), id(1))).toEqual({ layer: id(6) });
    const joined = apply(home, addEdge(11, 6, 6));
    expect(changeElsewhere(home, joined, id(1))).toEqual({ layer: id(5), target: { edge: id(11) } });
    expect(changeElsewhere(joined, home, id(1))).toEqual({ layer: id(5) });
  });

  it("counts a change of a line's type, color or pattern as shown", () => {
    for (const set of [{ type: "power" }, { color: "teal" as const }, { pattern: "dashed" as const }]) {
      expect(changeElsewhere(home, after({ op: "updateEdge", id: id(10), set }), null)).toBeNull();
    }
  });

  it("counts what only the panel shows as shown only while the panel is on it", () => {
    const described = after({ op: "updateNode", id: id(4), set: { description: "Old" } });

    expect(changeElsewhere(home, described, null)).toEqual({ layer: null, target: { node: id(4) } });
    expect(changeElsewhere(home, described, null, new Set([id(4)]))).toBeNull();
    // The open node, whose card is not there to change.
    const open = after({ op: "updateNode", id: id(2), set: { description: "Old" } });
    expect(changeElsewhere(home, open, id(2))).toEqual({ layer: id(1), target: { node: id(2) } });
    expect(changeElsewhere(home, open, id(2), new Set([id(2)]))).toBeNull();
  });
});
