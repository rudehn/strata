import { applyBatch, emptyGraph } from "@strata/core";
import type { Graph, Operation, Properties } from "@strata/core";
import { addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { markerOf } from "./lookalikes.ts";
import { choicesOf } from "./matching.ts";

function graph(...operations: Operation[]): Graph {
  const result = applyBatch(emptyGraph("Shop"), operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const disk = (n: number, fields: Parameters<typeof addNode>[1] = {}) => addNode(n, { name: "Disk", type: "", ...fields });
const text = (value: string) => ({ kind: "text", value }) as const;

/** What marks each node, in the order of the numbers. */
function marks(model: Graph, source?: number) {
  const choices = choicesOf(model);
  const mark = markerOf(model, choices, source === undefined ? undefined : id(source));
  const found = new Map(choices.map((choice) => [choice.node.id, mark(choice)]));
  return [...model.nodes.keys()].sort().map((node) => found.get(node));
}

describe("what tells look-alike nodes apart", () => {
  it("is nothing where name, type or place already does", () => {
    const model = graph(disk(1), disk(2, { type: "ssd" }), addNode(3, { name: "Rack" }), disk(4, { parentId: id(3) }));

    expect(marks(model, 1)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("is that one is the node being connected from", () => {
    expect(marks(graph(disk(1), disk(2)), 1)).toEqual(["this node", undefined]);
  });

  it("is how much is inside, where that differs", () => {
    const model = graph(disk(1), disk(2), addNode(3, { name: "Platter", parentId: id(1) }), addNode(4, { parentId: id(1) }));

    expect(marks(model).slice(0, 2)).toEqual(["2 inside", "empty"]);
  });

  it("is otherwise the first property, or the description, that differs", () => {
    const properties = (serial: string): Properties => ({ make: text("Acme"), serial: text(serial) });
    const model = graph(disk(1, { properties: properties("A-1") }), disk(2, { properties: properties("B-2") }));

    expect(marks(model)).toEqual(["serial: A-1", "serial: B-2"]);
    expect(marks(graph(disk(1, { description: "Left bay" }), disk(2, { description: "Right bay" })))).toEqual([
      "Left bay",
      "Right bay",
    ]);
  });

  it("is otherwise where it is on the canvas, among those that nothing else tells apart", () => {
    const at = (n: number, x: number, y: number) => disk(n, { x, y });
    // In the order they are drawn, whatever order they are listed in.
    expect(marks(graph(at(1, 0, 200), at(2, 300, 0)))).toEqual(["lower of 2", "upper of 2"]);
    expect(marks(graph(at(1, 300, 0), at(2, 0, 0)))).toEqual(["right of 2", "left of 2"]);
    expect(marks(graph(at(1, 0, 0), at(2, 0, 0)))).toEqual(["1 of 2, in the same spot", "2 of 2, in the same spot"]);
    expect(marks(graph(at(1, 0, 100), at(2, 500, 0), at(3, 0, 0)))).toEqual([
      "3rd of 3 from the top",
      "2nd of 3 from the top",
      "1st of 3 from the top",
    ]);
    expect(marks(graph(at(1, 200, 0), at(2, 100, 0), at(3, 0, 0)))).toEqual([
      "3rd of 3 from the left",
      "2nd of 3 from the left",
      "1st of 3 from the left",
    ]);
  });

  it("lists those alike in the order it numbers them", () => {
    const model = graph(disk(1, { x: 0, y: 200 }), disk(2, { x: 0, y: 0 }), disk(3, { x: 0, y: 100 }));

    expect(choicesOf(model).map(({ node }) => node.id)).toEqual([id(2), id(3), id(1)]);
  });

  it("counts past ten in English", () => {
    const found = marks(graph(...Array.from({ length: 23 }, (_, n) => disk(n + 1, { x: 0, y: n * 100 }))));

    expect([0, 1, 2, 10, 11, 12, 20, 21, 22].map((n) => found[n]?.split(" ")[0])).toEqual(
      ["1st", "2nd", "3rd", "11th", "12th", "13th", "21st", "22nd", "23rd"],
    );
  });

  it("puts one with no place where the canvas draws it, below the others", () => {
    const model = graph(disk(1, { x: null, y: null }), disk(2, { x: 0, y: 0 }));

    expect(marks(model)).toEqual(["lower of 2", "upper of 2"]);
  });

  it("is numbered among the others still to be told apart", () => {
    const model = graph(disk(1, { x: 0, y: 0 }), disk(2, { x: 0, y: 100 }), disk(3), addNode(4, { name: "Platter", parentId: id(3) }));

    expect(marks(model).slice(0, 3)).toEqual(["upper of 2", "lower of 2", "1 inside"]);
  });

  it("is short, and still differs where long values start alike", () => {
    const long = (end: string) => ({ note: text(`${"the same opening words ".repeat(5)}${end}`) });
    const found = marks(graph(disk(1, { properties: long("one"), y: 0 }), disk(2, { properties: long("two"), y: 100 })));

    expect(found).toEqual(["upper of 2", "lower of 2"]);
  });
});
