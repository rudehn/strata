// The model's types of connection by how much they are used, which their looks go by.
import { rankTypes } from "@strata/core";
import type { Graph, TypeRank } from "@strata/core";

const ranked = new WeakMap<Graph["edges"], ReadonlyMap<string, TypeRank>>();

/** The most used first. Worked out once for each set of connections. */
export function ranksOf(edges: Graph["edges"]): ReadonlyMap<string, TypeRank> {
  let ranks = ranked.get(edges);
  if (!ranks) ranked.set(edges, (ranks = new Map(rankTypes(edges.values()).map((rank) => [rank.type, rank]))));
  return ranks;
}
