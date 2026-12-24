// What a line says: its name or type, or how many connections of each type it stands for, and which things deeper than
// its two cards it really joins.
import type { Graph, GraphEdge, GraphNode, LayerLine } from "@strata/core";
import { compareNames } from "../../lib/order.ts";
import { nameOf } from "../actions.ts";
import { typeName } from "../typeName.ts";

export interface LineWords {
  /** "Cable", "wi-fi ×6, cable" or "7 connections"; "" when there is nothing to say. */
  main: string;
  /** "to Hue Bridge", "from proxy", "proxy to web", or "". */
  ends: string;
  /** Whether `main` is a name or a count, which get a place before a type does. */
  named: boolean;
  /** What pointing, focus and selecting show, and a screen reader is told. */
  whole: { main: string; ends: string };
}

export interface LineText {
  words: LineWords;
  /** The two parts of `words.ends`, each to be cut on its own: "" for an end that is not to be said. */
  from: string;
  to: string;
  /** The whole text as a sentence, for a screen reader. */
  spoken: string;
}

/** How many types a line says before it lumps the rest together. */
const TYPES = 2;

// Right-to-left text is set apart, or it would pull the counts and the "to" beside it out of order.
const apart = (text: string) => (/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(text) ? `\u2068${text}\u2069` : text);

const said = (node: GraphNode) => apart(nameOf(node));

const sameButForCase = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** What one connection is called, and in full. */
function oneOf({ name, type }: GraphEdge): Pick<LineWords, "main" | "named"> & { whole: string } {
  // Named as in the list of types, so that no type reads as another or as none.
  const [called, kind] = [name.trim(), type === "" ? "" : typeName(type, "no type")];
  const main = apart(called || kind);
  const whole = called && kind && !sameButForCase(called, kind) ? `${main} (${apart(kind)})` : main;
  return { main, named: called !== "", whole };
}

/** Connections counted by type, the most first, and in full. */
function severalOf(edges: readonly GraphEdge[]): Pick<LineWords, "main" | "named"> & { whole: string; typed: boolean } {
  const counts = new Map<string, number>();
  for (const { type } of edges) counts.set(type, (counts.get(type) ?? 0) + 1);
  if (counts.size === 1 && counts.has("")) {
    const main = `${edges.length} connections`;
    return { main, named: true, whole: main, typed: false };
  }
  const types = [...counts]
    .map(([type, count]) => ({ name: typeName(type, "no type"), count }))
    .sort((a, b) => b.count - a.count || compareNames(a.name, b.name));
  const each = types.map(({ name, count }) => (count > 1 ? `${apart(name)} ×${count}` : apart(name)));
  const rest = types.slice(TYPES).reduce((sum, { count }) => sum + count, 0);
  const others = rest > 0 ? ` and ${rest} ${rest === 1 ? "other" : "others"}` : "";
  return { main: each.slice(0, TYPES).join(", ") + others, named: true, whole: each.join(", "), typed: true };
}

const NOWHERE = { name: "", path: "" };

/**
 * The one thing deeper than a card that every connection of the line ends on, and where it is within that card, or
 * nothing if they end on different things, on the card itself, or on something without a name.
 */
function deepEnd(graph: Graph, card: string, ends: readonly string[]): typeof NOWHERE {
  const [first] = ends as [string, ...string[]];
  if (first === card || ends.some((end) => end !== first)) return NOWHERE;
  let node = graph.nodes.get(first)!;
  if (!node.name.trim()) return NOWHERE;
  const name = said(node);
  const path = [name];
  while (node.id !== card && node.parentId !== null) {
    node = graph.nodes.get(node.parentId)!;
    path.unshift(said(node));
  }
  return { name, path: path.join(" / ") };
}

function bothEnds(from: string, to: string): string {
  if (from && to) return `${from} to ${to}`;
  if (to) return `to ${to}`;
  return from ? `from ${from}` : "";
}

export function lineText(graph: Graph, { sourceId, targetId, edges }: LayerLine): LineText {
  const several = edges.length > 1 ? severalOf(edges) : undefined;
  const { main, named, whole } = several ?? oneOf(edges[0]!);
  const from = deepEnd(graph, sourceId, edges.map((edge) => edge.sourceId));
  const to = deepEnd(graph, targetId, edges.map((edge) => edge.targetId));
  const words = {
    main,
    named,
    ends: bothEnds(from.name, to.name),
    whole: { main: whole, ends: bothEnds(from.path, to.path) },
  };
  // Where a deeper end is takes the place of its card's name, so that nothing is heard twice.
  const at = (card: string, end: typeof NOWHERE) => end.path || said(graph.nodes.get(card)!);
  const between = `from ${at(sourceId, from)} to ${at(targetId, to)}`;
  const spoken =
    several && !several.typed
      ? `${whole} ${between}`
      : `${several ? "Connections" : "Connection"} ${between}${whole ? `: ${whole}` : ""}`;
  return { words, from: from.name, to: to.name, spoken };
}

export const lineWords = (graph: Graph, line: LayerLine): LineWords => lineText(graph, line).words;
