import { emptyGraph, extendProposal } from "@strata/core";
import type { Graph, GraphNode, Operation, Proposal } from "@strata/core";
import { beforeEach, describe, expect, it } from "vitest";
import { isExpected, proposals, proposedOf, showProposal } from "./proposals.ts";

const node: GraphNode = {
  id: "5e6f7a8b-0000-4000-8000-000000000003",
  parentId: null,
  type: "",
  name: "A",
  description: "",
  properties: {},
  x: 0,
  y: 0,
  width: 184,
  height: 64,
};
const add: Operation = { op: "addNode", node };
const graph: Graph = emptyGraph("Shop");
const proposalOf = (operations: Operation[]): Proposal => {
  const made = extendProposal(graph, null, operations);
  if (!made.ok || !made.proposal) throw new Error("No proposal was made.");
  return made.proposal;
};

beforeEach(() => {
  localStorage.clear();
  proposals.setState({}, true);
});

describe("the model as a proposal would have it", () => {
  it("is the model itself with none, or with one that no longer fits", () => {
    expect(proposedOf(graph, null)).toBe(graph);
    const broken = proposalOf([add]);
    const there = proposedOf(graph, broken);

    expect(proposedOf(there, broken)).toBe(there);
  });

  it("is worked out once for a model and a proposal", () => {
    const proposal = proposalOf([add]);

    const proposed = proposedOf(graph, proposal);

    expect(proposed.nodes.has(node.id)).toBe(true);
    expect(proposedOf(graph, proposal)).toBe(proposed);
  });
});

describe("the proposal that the canvas is given", () => {
  it("is expected after a reload for as long as one is kept", () => {
    expect(isExpected("m")).toBe(false);

    showProposal("m", proposalOf([add]), true);
    proposals.setState({}, true);

    expect(isExpected("m")).toBe(true);
    showProposal("m", null, false);
    proposals.setState({}, true);
    expect(isExpected("m")).toBe(false);
  });

  it("is not expected once the chat has said what there is", () => {
    showProposal("m", null, true);

    expect(isExpected("m")).toBe(false);
  });
});
