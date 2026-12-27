import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { batch, changes, graphs } from "./randomGraphs.ts";
import { applied } from "./testFixtures.ts";
import { diffGraphs, extendProposal, planReversal, proposalSchema, standingOf } from "./index.ts";
import type { Graph, Operation, Proposal } from "./index.ts";

/** Extends a proposal, which the test expects to work. */
function extended(graph: Graph, proposal: Proposal | null, operations: Operation[]) {
  const result = extendProposal(graph, proposal, operations);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result;
}

// Not a speed limit: a thousand random graphs take a second on an idle machine, and several times that on a busy one.
const SLOW = { timeout: 30_000 };

describe("for any two graphs", SLOW, () => {
  it("diffGraphs makes one of the other", async () => {
    await fc.assert(
      fc.property(graphs, graphs, (a, b) => {
        expect(applied(a, diffGraphs(a, b)).graph).toEqual(b);
      }),
      { numRuns: 1000 },
    );
  });
});

describe("a proposal, for any graph and any change", SLOW, () => {
  it("fits, and accepted then reversed leaves the graph as it was", async () => {
    await fc.assert(
      fc.property(graphs, changes, (graph, wishes) => {
        const change = batch(graph, wishes);
        const { proposal, graph: proposed } = extended(graph, null, change.operations);

        expect(proposed).toEqual(change.graph);
        if (!proposal) return void expect(change.graph).toEqual(graph);
        expect(proposalSchema.parse(proposal)).toEqual(proposal);
        const standing = standingOf(graph, proposal);
        expect(standing).toEqual({ state: "fits", graph: change.graph, operations: proposal.operations });
        const accepted = applied(graph, proposal.operations);
        const undo = planReversal(accepted.graph, accepted.effects);
        expect(undo.conflicts).toEqual([]);
        expect(applied(accepted.graph, undo.operations).graph).toEqual(graph);
      }),
      { numRuns: 1000 },
    );
  });

  it("is the same extended in two calls as in one", async () => {
    await fc.assert(
      fc.property(graphs, changes, changes, (graph, first, second) => {
        const one = batch(graph, first);
        const two = batch(one.graph, second);

        const both = extended(graph, extended(graph, null, one.operations).proposal, two.operations);
        const once = extended(graph, null, [...one.operations, ...two.operations]);

        expect(both.graph).toEqual(two.graph);
        expect(once.graph).toEqual(two.graph);
        if (both.proposal) expect(standingOf(graph, both.proposal)).toMatchObject({ state: "fits", graph: two.graph });
      }),
      { numRuns: 1000 },
    );
  });

  it("never fits a graph in which what it sets or removes is otherwise than it was", async () => {
    await fc.assert(
      fc.property(graphs, changes, changes, (graph, wishes, others) => {
        const { proposal } = extended(graph, null, batch(graph, wishes).operations);
        if (!proposal) return;
        const current = batch(graph, others).graph;

        const standing = standingOf(current, proposal);

        if (standing.state === "broken") return;
        expect(applied(current, standing.operations).graph).toEqual(standing.graph);
        if (standing.state !== "fits") return;
        // What it takes away is what it would have taken away when it was made.
        const gone = (before: Graph, after: Graph) => ({
          nodes: [...before.nodes.values()].filter((node) => !after.nodes.has(node.id)),
          edges: [...before.edges.values()].filter((edge) => !after.edges.has(edge.id)),
        });
        const sorted = ({ nodes, edges }: ReturnType<typeof gone>) =>
          [...nodes, ...edges].sort((a, b) => a.id.localeCompare(b.id));
        const then = applied(graph, proposal.operations).graph;
        expect(sorted(gone(current, standing.graph))).toEqual(sorted(gone(graph, then)));
      }),
      { numRuns: 2000 },
    );
  });
});
