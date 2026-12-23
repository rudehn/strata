import { applyBatch, emptyGraph } from "@strata/core";
import type { Graph, Operation } from "@strata/core";
import { addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { choicesOf, matching } from "./matching.ts";

function graph(...operations: Operation[]): Graph {
  const result = applyBatch(emptyGraph("Shop"), operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const model = graph(
  addNode(1, { name: "Rack" }),
  addNode(2, { name: "Server", parentId: id(1) }),
  addNode(3, { name: "Disk", parentId: id(2) }),
  addNode(4, { name: "Disk" }),
  addNode(5, { name: "Old disk" }),
  addNode(6, { name: "" }),
);

const listed = (text: string, limit = 50) =>
  matching(choicesOf(model), text, undefined, limit).found.map(({ name, place }) => `${name} ${place}`);

describe("the nodes to choose from", () => {
  it("are in name order, each with where it is", () => {
    expect(listed("")).toEqual([
      "Disk at the top",
      "Disk in Rack / Server",
      "Old disk at the top",
      "Rack at the top",
      "Server in Rack",
      "unnamed node at the top",
    ]);
  });

  it("are found whatever the accents, as search finds them", () => {
    const accented = graph(addNode(1, { name: "Café" }), addNode(2, { name: "Straße", parentId: id(1) }));
    const names = (text: string) => matching(choicesOf(accented), text, undefined, 50).found.map(({ name }) => name);

    expect(names("cafe")).toEqual(["Café", "Straße"]);
    expect(names("STRASSE")).toEqual(["Straße"]);
  });

  it("are found by name, and then by the way to them, whatever the case", () => {
    expect(listed("DISK")).toEqual(["Disk at the top", "Disk in Rack / Server", "Old disk at the top"]);
    expect(listed("rack")).toEqual(["Rack at the top", "Disk in Rack / Server", "Server in Rack"]);
    expect(listed("server / di")).toEqual(["Disk in Rack / Server"]);
    expect(listed("nothing")).toEqual([]);
  });

  it("are cut to the limit, saying how many there are", () => {
    const { found, total } = matching(choicesOf(model), "", undefined, 2);

    expect(found).toHaveLength(2);
    expect(total).toBe(6);
  });

  it("leave out what is excluded", () => {
    const { total } = matching(choicesOf(model), "disk", (node) => node.parentId === null, 50);

    expect(total).toBe(1);
  });
});
