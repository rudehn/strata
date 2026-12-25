// Finding things in a model by their names, types, descriptions and properties.
import { asText } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode, PropertyValue } from "./schema.ts";
import { collator } from "./order.ts";

export interface Found {
  kind: "node" | "edge";
  id: string;
  /** What matched, when it was not the name. */
  match?: { field: "type" | "description" } | { field: "property"; key: string };
}

// What is dropped: the accents of Latin, Greek and Cyrillic letters, the vowel marks of Arabic, and the mark that asks for
// a picture to be drawn in color. Marks of other scripts change what a letter is, and stay.
const DROPPED = /[\u0300-\u036f\u064b-\u065f\u0670\ufe0f]/g;

// What people type one for the other: a keyboard has only the plain one.
const LIKE: ReadonlyMap<string, string> = new Map(
  (
    [
      ["'", "\u2018\u2019\u201a\u201b\u02bc\u2032"],
      ['"', "\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb"],
      ["-", "\u2010\u2012\u2013\u2014\u2015\u2212"],
      ["o", "\u00f8"],
      ["l", "\u0142"],
      ["d", "\u0111"],
      // A Greek sigma at the end of a word has a form of its own.
      ["σ", "ς"],
    ] as const
  ).flatMap(([plain, others]) => [...others].map((other) => [other, plain] as const)),
);

// Each letter that is not ASCII, which needs nothing but lower case. Written without the "u" flag, which is much slower.
const BEYOND = /[\u0080-\ud7ff\ue000-\uffff]|[\ud800-\udbff][\udc00-\udfff]/g;

// Normalizing is slow and a model has few different letters, so each is worked out once.
const letters = new Map<string, string>();

/** Going through upper case brings together what lower case alone keeps apart, such as "ß" and "SS". */
function foldLetter(letter: string): string {
  let known = letters.get(letter);
  if (known === undefined) {
    const bare = letter.normalize("NFKD").replace(DROPPED, "").toUpperCase().toLowerCase();
    known = Array.from(bare, (each) => LIKE.get(each) ?? each).join("");
    letters.set(letter, known);
  }
  return known;
}

// A word is the same written with a hyphen or without it, as "wi-fi" is: one between two letters, or a letter and a
// digit, is dropped. What joins two numbers, or nothing, says something of its own.
const JOINING = /(?<=[\p{L}\p{M}])-(?=[\p{L}\p{N}])|(?<=\p{N})-(?=\p{L})/gu;
// Of what is typed, also one at the end of a word, which what joins it has yet to follow, and one at the start of a
// word before a letter, taken from the word it was in.
const TYPED = new RegExp(`${JOINING.source}|(?<=[\\p{L}\\p{M}\\p{N}])-(?=\\s|$)|(?<=^|\\s)-(?=\\p{L})`, "gu");

const letterwise = (text: string) => text.replace(BEYOND, foldLetter).toLowerCase();

/** The text without case, accents or the hyphens within words, the same for everyone whatever their language. */
export function fold(text: string): string {
  const folded = letterwise(text);
  return folded.includes("-") ? folded.replace(JOINING, "") : folded;
}

/** As fold, for what is being typed to look for. */
export function foldQuery(query: string): string {
  const folded = letterwise(query);
  return folded.includes("-") ? folded.replace(TYPED, "") : folded;
}

const wordsOf = (query: string) => foldQuery(query).split(/\s+/).filter(Boolean);

/** A property as a line of a result shows it, so that text copied from there is found. */
const shownAs = (key: string, value: PropertyValue) => `${key}: ${asText(value)}`;

interface Folded {
  name: string;
  /** Every field, a line each, so that no word is found across two. */
  all: string;
}

// Folding a large model takes much longer than looking through it. A node or edge that changes is a new object, so what
// was folded for an object stays true.
const folded = new WeakMap<GraphNode | GraphEdge, Folded>();

function foldedOf(thing: GraphNode | GraphEdge): Folded {
  let known = folded.get(thing);
  if (!known) {
    let rest = thing.type;
    if ("description" in thing) rest += `\n${thing.description}`;
    for (const key in thing.properties) rest += `\n${shownAs(key, thing.properties[key]!)}`;
    const name = fold(thing.name);
    known = { name: name.replace(/\s+/g, " ").trim(), all: `${name}\n${fold(rest)}` };
    folded.set(thing, known);
  }
  return known;
}

/** The field that holds the most of the words the name does not. */
function matchOf(thing: GraphNode | GraphEdge, missing: readonly string[]): Found["match"] {
  let best: Found["match"];
  let most = 0;
  function consider(text: string, match: NonNullable<Found["match"]>): void {
    const within = fold(text);
    const count = missing.filter((word) => within.includes(word)).length;
    if (count > most) [best, most] = [match, count];
  }
  consider(thing.type, { field: "type" });
  for (const [key, value] of Object.entries(thing.properties)) {
    consider(shownAs(key, value), { field: "property", key });
  }
  if ("description" in thing) consider(thing.description, { field: "description" });
  return best;
}

interface Hit {
  kind: Found["kind"];
  thing: GraphNode | GraphEdge;
  name: string;
}

/** By name, and what has none after all that has. */
const byName = (a: Hit, b: Hit) => Number(!a.name) - Number(!b.name) || collator.compare(a.name, b.name);

/** The first so many of the hits added, in order of name, and how many were added. Sorting them all takes too long. */
function firstByName(limit: number) {
  const first: Hit[] = [];
  let count = 0;
  return {
    first,
    count: () => count,
    add(hit: Hit): void {
      count += 1;
      if (first.length >= limit && (limit === 0 || byName(hit, first.at(-1)!) >= 0)) return;
      // After those it equals, so that they stay in the order they came in.
      let low = 0;
      let high = first.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (byName(first[middle]!, hit) <= 0) low = middle + 1;
        else high = middle;
      }
      first.splice(low, 0, hit);
      if (first.length > limit) first.pop();
    },
  };
}

/**
 * The nodes and connections that hold every word of the text. Those whose names start with the text come first, then
 * those whose names hold it, then the rest, each in order of name with the unnamed last.
 *
 * @param limit how many to give; `total` counts them all.
 */
export function searchGraph(graph: Graph, text: string, limit: number): { found: Found[]; total: number } {
  const words = wordsOf(text);
  if (words.length === 0) return { found: [], total: 0 };
  const phrase = words.join(" ");
  const starting = firstByName(limit);
  const holding = firstByName(limit);
  const others = firstByName(limit);

  function look(kind: Found["kind"], thing: GraphNode | GraphEdge): void {
    const { name, all } = foldedOf(thing);
    for (const word of words) if (!all.includes(word)) return;
    const rank = name.startsWith(phrase) ? starting : name.includes(phrase) ? holding : others;
    rank.add({ kind, thing, name });
  }
  for (const node of graph.nodes.values()) look("node", node);
  for (const edge of graph.edges.values()) look("edge", edge);

  const ranks = [starting, holding, others];
  const found = ranks
    .flatMap((rank) => rank.first)
    .slice(0, limit)
    .map(({ kind, thing, name }): Found => {
      const missing = words.filter((word) => !name.includes(word));
      const match = missing.length > 0 ? matchOf(thing, missing) : undefined;
      return match ? { kind, id: thing.id, match } : { kind, id: thing.id };
    });
  return { found, total: ranks.reduce((sum, rank) => sum + rank.count(), 0) };
}

/**
 * Where the words of the query are in the text as it is written, for showing them: pairs of where one starts and ends, in
 * order and never overlapping.
 */
export function matchRanges(text: string, query: string): [start: number, end: number][] {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  // Folding can change a letter's length, so where each folded unit came from is kept.
  let within = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const letter of text) {
    const units = fold(letter);
    // An accent typed as a mark of its own folds to nothing, and belongs to the letter before it.
    if (units === "") {
      for (let index = ends.length - 1; index >= 0 && ends[index] === at; index -= 1) ends[index] = at + letter.length;
    }
    for (let unit = 0; unit < units.length; unit += 1) {
      starts.push(at);
      ends.push(at + letter.length);
    }
    within += units;
    at += letter.length;
  }
  // The hyphens that folding the whole text drops, which what is marked then covers.
  const dropped = new Set(Array.from(within.matchAll(JOINING), (match) => match.index));
  if (dropped.size > 0) {
    const kept = <T,>(_: T, unit: number) => !dropped.has(unit);
    const [from, to] = [starts.filter(kept), ends.filter(kept)];
    starts.splice(0, starts.length, ...from);
    ends.splice(0, ends.length, ...to);
    within = within.replace(JOINING, "");
  }

  const ranges: [number, number][] = [];
  for (const word of words) {
    for (let found = within.indexOf(word); found >= 0; found = within.indexOf(word, found + 1)) {
      ranges.push([starts[found]!, ends[found + word.length - 1]!]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const [start, end] of ranges) {
    const last = joined.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined;
}
