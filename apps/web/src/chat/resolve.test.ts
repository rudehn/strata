import { emptyGraph, extendProposal } from "@strata/core";
import type { Graph, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { resolverOf } from "./resolve.ts";

const ONE = "1a2b3c4d-0000-4000-8000-000000000001";
const TWO = "1a2b3c4d-0000-4000-8000-000000000002";
const NEW = "5e6f7a8b-0000-4000-8000-000000000003";

const node = (id: string): GraphNode => ({
  id,
  parentId: null,
  type: "",
  name: "A",
  description: "",
  properties: {},
  x: 0,
  y: 0,
  width: 184,
  height: 64,
});
const graphOf = (...ids: string[]): Graph => ({ ...emptyGraph("Shop"), nodes: new Map(ids.map((id) => [id, node(id)])) });

describe("what a link names", () => {
  it("is found by a short id or a whole one", () => {
    const resolve = resolverOf(graphOf(ONE), null);

    expect(resolve("node", "1a2b3c4d")).toBe(ONE);
    expect(resolve("node", ONE.toUpperCase())).toBe(ONE);
    expect(resolve("connection", "1a2b3c4d")).toBeNull();
  });

  it("is nothing where it fits more than one, or is shorter than any short id", () => {
    const resolve = resolverOf(graphOf(ONE, TWO), null);

    expect(resolve("node", "1a2b3c4d")).toBeNull();
    expect(resolve("node", TWO)).toBe(TWO);
    expect(resolve("node", "1a2b")).toBeNull();
  });

  it("is found where it is only proposed, and counts against what else fits", () => {
    const graph = graphOf(ONE);
    const extended = extendProposal(graph, null, [{ op: "addNode", node: node(NEW) }, { op: "addNode", node: node(TWO) }]);
    if (!extended.ok || !extended.proposal) throw new Error("No proposal was made.");
    const resolve = resolverOf(graph, extended.proposal);

    expect(resolve("node", NEW)).toBe(NEW);
    expect(resolve("node", "1a2b3c4d")).toBeNull();
  });

  it("is found where it would be removed", () => {
    const graph = graphOf(ONE);
    const extended = extendProposal(graph, null, [{ op: "removeNode", id: ONE }]);
    if (!extended.ok || !extended.proposal) throw new Error("No proposal was made.");

    expect(resolverOf(graph, extended.proposal)("node", ONE)).toBe(ONE);
  });
});
