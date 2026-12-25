import { applyBatch, emptyGraph, extendProposal, standingOf } from "@strata/core";
import type { Graph, Operation } from "@strata/core";
import { describe, expect, it } from "vitest";
import { addEdge, addNode, edge, id } from "../editor/storeTesting.ts";
import { changedOf, summaryOf } from "./proposalWords.ts";
import type { ValueLine } from "./proposalWords.ts";

function changed(graph: Graph, operations: Operation[]): Graph {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}
const build = (...operations: Operation[]) => changed(emptyGraph("Shop"), operations);

const shop = build(
  addNode(1, { name: "Rack" }),
  addNode(2, { name: "Disk", parentId: id(1) }),
  addNode(3, { name: "Server" }),
  addEdge(11, 2, 3),
);

function proposed(operations: Operation[], graph = shop) {
  const made = extendProposal(graph, null, operations);
  if (!made.ok || !made.proposal) throw new Error("No proposal.");
  return made;
}
const lines = (operations: Operation[]) => summaryOf(shop, proposed(operations).graph).layers.map((each) => each.text);
const said = ({ name, property, lead, value }: ValueLine) =>
  `${name}: ${property === undefined ? "" : `${property} `}${lead}${value === undefined ? "" : ` “${value}”`}`;
const rename = (n: number, name: string): Operation => ({ op: "updateNode", id: id(n), set: { name } });
const remove = (n: number): Operation => ({ op: "removeNode", id: id(n) });

describe("what a proposal would do, in a line for each layer", () => {
  it("counts nodes and connections together by what becomes of them", () => {
    expect(lines([addNode(4), addNode(5, { parentId: id(1) }), addNode(6, { parentId: id(1) }), { op: "addEdge", edge: edge(12, 5, 6) }])).toEqual([
      "At the top: 1 node added",
      "In Rack: 2 nodes and 1 connection added",
    ]);
  });

  it("names each thing done, and a layer by its whole way", () => {
    expect(
      lines([addNode(4, { parentId: id(2) }), rename(3, "Host"), { op: "updateNode", id: id(1), set: { x: 500 } }]),
    ).toEqual(["At the top: 1 node changed, 1 node moved", "In Rack / Disk: 1 node added"]);
  });

  it("names a layer far down by the last two of its way", () => {
    expect(lines([addNode(4, { parentId: id(2) }), addNode(5, { parentId: id(4), name: "Sector" })])).toEqual([
      "In Rack / Disk: 1 node added",
      "In … / Disk / Node 4: 1 node added",
    ]);
  });

  it("counts what goes with everything inside, and says so in all when it is in more than one layer", () => {
    const summary = summaryOf(shop, proposed([remove(1)]).graph);

    expect(summary.layers.map((each) => each.text)).toEqual(["At the top: 1 node removed", "In Rack: 1 node and 1 connection removed"]);
    expect(summary.goes).toBe("2 nodes and 1 connection would be removed in all, with everything inside.");
    expect(summaryOf(shop, proposed([{ op: "removeEdge", id: id(11) }]).graph).goes).toBeUndefined();
  });

  it("says what would become of the model's own name and description", () => {
    const summary = summaryOf(shop, proposed([{ op: "updateModel", set: { name: "Store", description: "Notes" } }]).graph);

    expect(summary.layers).toEqual([]);
    expect(summary.model.map(said)).toEqual([
      "The model: name becomes “Store”",
      "The model: description becomes “Notes”",
    ]);
  });

  it("knows which cards of a layer to bring into view", () => {
    const summary = summaryOf(shop, proposed([addNode(4), rename(2, "Vault"), remove(3)]).graph);
    const of = new Map(summary.layers.map(({ layer, ids }) => [layer, [...ids].sort()]));

    expect(of.get(id(1))).toEqual([id(2), id(3)]);
    // With the ends of the connection that goes, which is counted in the layer of its source.
    expect(of.get(null)).toEqual([id(3), id(4)]);
  });
});

describe("what each changed thing would become", () => {
  const values = (operations: Operation[], graph = shop) =>
    summaryOf(graph, proposed(operations, graph).graph).layers.flatMap((each) => each.values.map(said));

  it("says the new value of a name, a type, a description and a property", () => {
    expect(
      values([
        { op: "updateNode", id: id(3), set: { name: "Host", type: "computer", description: "Downstairs" }, properties: { ram: { kind: "number", value: 16 } } },
      ]),
    ).toEqual([
      "Server: name becomes “Host”",
      "Server: type becomes “computer”",
      "Server: description becomes “Downstairs”",
      "Server: ram becomes “16”",
    ]);
  });

  it("says of a value that is taken away that it is", () => {
    const full = changed(shop, [
      { op: "updateNode", id: id(3), set: { type: "computer" }, properties: { ram: { kind: "number", value: 16 } } },
      { op: "updateEdge", id: id(11), set: { name: "feeds", color: "teal", pattern: "dashed" } },
    ]);

    expect(
      values(
        [
          { op: "updateNode", id: id(3), set: { type: "" }, properties: { ram: null } },
          { op: "updateEdge", id: id(11), set: { name: "", color: null, pattern: null } },
        ],
        full,
      ).sort(),
    ).toEqual([
      "Server: ram is taken away",
      "Server: type is taken away",
      "feeds: color is taken away",
      "feeds: line pattern is taken away",
      "feeds: name is taken away",
    ]);
  });

  it("says the colors, patterns and ends of a connection", () => {
    expect(values([{ op: "updateEdge", id: id(11), set: { color: "teal", pattern: "dotted", targetId: id(1) } }])).toEqual([
      "Disk to Server: color becomes “teal”",
      "Disk to Server: line pattern becomes “dotted”",
      "Disk to Server: ends become “Disk to Rack”",
    ]);
  });

  it("says where a node moves into, and nothing of a place on the same layer", () => {
    expect(values([{ op: "updateNode", id: id(3), set: { parentId: id(1) } }])).toEqual(["Server: moves into “Rack”"]);
    expect(values([{ op: "updateNode", id: id(2), set: { parentId: null } }])).toEqual(["Disk: moves to the top"]);
    expect(values([{ op: "updateNode", id: id(3), set: { x: 900 } }])).toEqual([]);
    expect(values([{ op: "updateNode", id: id(3), set: { width: 300 } }])).toEqual([
      "Server: size on the canvas becomes “300 by 64”",
    ]);
  });

  it("shows marks that would turn text around, rather than obeying them", () => {
    const [line] = values([rename(3, "gpj\u202E.exe\u2066")]);
    expect(line).toBe("Server: name becomes “gpj[U+202E].exe[U+2066]”");
  });
});

describe("names from outside, in the lines of what would change", () => {
  const forged = "size\nServer: type becomes\u2028“x”\r\u202E";
  const flat = "size Server: type becomes “x” [U+202E]";
  const values = (operations: Operation[], graph = shop) =>
    summaryOf(graph, proposed(operations, graph).graph).layers.flatMap((each) => each.values);

  it("puts the name of a property on one line, and keeps it apart from the words round it", () => {
    const [line] = values([{ op: "updateNode", id: id(3), set: {}, properties: { [forged]: { kind: "number", value: 1 } } }]);

    expect(line).toMatchObject({ property: flat, lead: "becomes", value: "1" });
  });

  it("puts the names of nodes, connections and types on one line too", () => {
    const odd = changed(shop, [rename(3, forged), rename(2, forged)]);
    const lines = values(
      [
        { op: "updateNode", id: id(3), set: { type: forged } },
        { op: "updateNode", id: id(2), set: { parentId: null } },
        { op: "updateEdge", id: id(11), set: { name: forged, targetId: id(1) } },
      ],
      odd,
    );

    expect(lines.length).toBeGreaterThan(3);
    for (const { name, value = "" } of lines) expect(`${name}${value}`).not.toMatch(/[\n\r\u2028\u202E]/);
  });
});

describe("what has changed since a proposal was made", () => {
  const since = (operations: Operation[], meanwhile: Operation[]) => {
    const { proposal } = proposed(operations);
    const now = changed(shop, meanwhile);
    const standing = standingOf(now, proposal!);
    if (standing.state !== "changed") throw new Error(standing.state);
    return changedOf(now, standing.changes).map((each) => each.text);
  };

  it("says for each thing which of it, in plain words", () => {
    const moveAndName: Operation = { op: "updateNode", id: id(2), set: { name: "Vault", x: 5, y: 5 }, properties: { size: { kind: "number", value: 2 } } };
    const theirs: Operation = { op: "updateNode", id: id(2), set: { name: "Tape", x: 7, y: 7 }, properties: { size: { kind: "number", value: 3 } } };

    expect(since([moveAndName], [theirs])).toEqual(["Tape: name, place and size"]);
  });

  it("says of what would go that it, or something in or on it, is not as it was", () => {
    expect(since([remove(1)], [addNode(4, { parentId: id(1) })])).toEqual(["Rack, which would be removed: it or something in it has changed"]);
    expect(since([{ op: "removeEdge", id: id(11) }], [{ op: "updateEdge", id: id(11), set: { name: "copies" } }])).toEqual([
      "copies, which would be removed: it has changed",
    ]);
  });

  it("names a connection without a name by its ends, and the model as the model", () => {
    expect(
      since(
        [{ op: "updateEdge", id: id(11), set: { type: "cable" } }, { op: "updateModel", set: { description: "A" } }],
        [{ op: "updateEdge", id: id(11), set: { type: "fibre" } }, { op: "updateModel", set: { description: "B" } }],
      ),
    ).toEqual(["The model: description", "Disk to Server: type"]);
  });
});
