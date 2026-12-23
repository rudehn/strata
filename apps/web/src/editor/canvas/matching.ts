// The nodes to choose one from, by name or by the way to it.
import { fold } from "@strata/core";
import type { Graph, GraphNode } from "@strata/core";
import { nameOf } from "../actions.ts";
import { wayTo } from "../layer.ts";
import { compare, positions } from "./positions.ts";

export interface Choice {
  node: GraphNode;
  name: string;
  /** Where it is, which tells nodes of one name apart. */
  place: string;
}

interface Searched extends Choice {
  // Without case or accents, ready to be looked in.
  key: string;
  path: string;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every node of the model, in the order they are listed. Worked out once for a model, not at each letter typed. */
export function choicesOf(graph: Graph): readonly Searched[] {
  const way = wayTo(graph);
  const where = positions(graph);
  return [...graph.nodes.values()]
    .map((node) => {
      const [name, containers] = [nameOf(node), way(node.parentId)];
      const place = containers ? `in ${containers}` : "at the top";
      return { node, name, place, key: fold(name), path: fold(containers ? `${containers} / ${name}` : name) };
    })
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) ||
        collator.compare(a.place, b.place) ||
        // Those listed alike come in the order their marks count them.
        compare(where(a.node), where(b.node)).order,
    );
}

/** Those whose names start with the text, then those that contain it, then those it is on the way to. */
export function matching(
  choices: readonly Searched[],
  text: string,
  exclude: ((node: GraphNode) => boolean) | undefined,
  limit: number,
): { found: Choice[]; total: number } {
  const sought = fold(text.trim());
  const ranked: [Choice[], Choice[], Choice[]] = [[], [], []];
  let total = 0;
  for (const choice of choices) {
    if (exclude?.(choice.node) || !choice.path.includes(sought)) continue;
    total += 1;
    const rank = choice.key.startsWith(sought) ? 0 : choice.key.includes(sought) ? 1 : 2;
    if (ranked[rank].length < limit) ranked[rank].push(choice);
  }
  return { found: ranked.flat().slice(0, limit), total };
}
