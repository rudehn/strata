import { collator } from "./order.ts";
import type { EdgeColor, EdgePattern, GraphEdge } from "./schema.ts";

export interface Look {
  color: EdgeColor;
  pattern: EdgePattern;
}

export const PLAIN: Look = { color: "gray", pattern: "solid" };

export interface TypeRank {
  type: string;
  count: number;
  look: Look;
}

// For the most used types, the first of them first. More than these are not told apart at a glance.
const LOOKS: readonly Look[] = [
  { color: "teal", pattern: "solid" },
  { color: "orange", pattern: "dashed" },
  { color: "violet", pattern: "dotted" },
  { color: "pink", pattern: "dash-dot" },
  { color: "amber", pattern: "long-dashed" },
];

/** The model's types of connection, the most used first, then by name, "" last. */
export function rankTypes(edges: Iterable<GraphEdge>): TypeRank[] {
  const counts = new Map<string, number>();
  for (const { type } of edges) counts.set(type, (counts.get(type) ?? 0) + 1);
  const untyped = counts.get("");
  counts.delete("");
  // By code units where the names are one to a reader, so that every browser gives the same looks.
  const typed = [...counts].sort(
    ([a, many], [b, others]) => others - many || collator.compare(a, b) || (a < b ? -1 : 1),
  );
  // One type has nothing to be told apart from.
  const ranks = typed.map(([type, count], rank) => ({
    type,
    count,
    look: (typed.length > 1 && LOOKS[rank]) || PLAIN,
  }));
  if (untyped !== undefined) ranks.push({ type: "", count: untyped, look: PLAIN });
  return ranks;
}

/** How a connection is drawn: what was chosen for it, and for the rest what goes with its type. */
export function lookOf(edge: GraphEdge, ranks: ReadonlyMap<string, TypeRank>): Look {
  const automatic = ranks.get(edge.type)?.look ?? PLAIN;
  return { color: edge.color ?? automatic.color, pattern: edge.pattern ?? automatic.pattern };
}

/** The look of a line; "double" when its connections differ in type or in look. */
export function lineLook(edges: readonly GraphEdge[], ranks: ReadonlyMap<string, TypeRank>): Look | "double" {
  const [first, ...others] = edges;
  if (!first) return PLAIN;
  const look = lookOf(first, ranks);
  const alike = (edge: GraphEdge): boolean => {
    const { color, pattern } = lookOf(edge, ranks);
    return edge.type === first.type && color === look.color && pattern === look.pattern;
  };
  return others.every(alike) ? look : "double";
}
