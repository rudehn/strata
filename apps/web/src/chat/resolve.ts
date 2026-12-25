// What a link in an answer or a step names: ids come short or whole, so by their start.
import type { Graph, Proposal } from "@strata/core";
import { proposedOf } from "../editor/proposals.ts";

export type Kind = "node" | "connection";
/** The whole id of what there is to go to, or null where the reference names nothing, or more than one thing. */
export type Resolve = (kind: Kind, ref: string) => string | null;

// The shortest a short id is.
const SHORTEST = 8;

export function resolverOf(graph: Graph, proposal: Proposal | null): Resolve {
  // With what is proposed, as the answer was written with it in sight.
  const seen = proposedOf(graph, proposal);
  return (kind, ref) => {
    const start = ref.toLowerCase();
    if (start.length < SHORTEST) return null;
    // What there is, also what would be removed, and what would be added.
    const of = kind === "node" ? "nodes" : "edges";
    const ids = new Set([...graph[of].keys(), ...seen[of].keys()]);
    let found: string | null = null;
    for (const id of ids) {
      if (!id.startsWith(start)) continue;
      if (found !== null) return null;
      found = id;
    }
    return found;
  };
}
