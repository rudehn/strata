import { applyBatch, emptyGraph } from "@strata/core";
import type { Graph, Operation, Properties } from "@strata/core";
import { addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { marksOf } from "./lookalikes.ts";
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
  const found = marksOf(model, choices, source === undefined ? undefined : id(source));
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

  it("is otherwise a number, among those that nothing else tells apart", () => {
    expect(marks(graph(disk(1), disk(2)))).toEqual(["1 of 2", "2 of 2"]);
    const model = graph(disk(1), disk(2), disk(3), addNode(4, { name: "Platter", parentId: id(3) }));

    expect(marks(model).slice(0, 3)).toEqual(["1 of 2", "2 of 2", "1 inside"]);
  });

  it("is short, and still differs where long values start alike", () => {
    const long = (end: string) => ({ note: text(`${"the same opening words ".repeat(5)}${end}`) });
    const found = marks(graph(disk(1, { properties: long("one") }), disk(2, { properties: long("two") })));

    expect(found).toEqual(["1 of 2", "2 of 2"]);
  });
});
