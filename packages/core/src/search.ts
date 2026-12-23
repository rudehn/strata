// Finding things in a model by their names, types, descriptions and properties.
import { asText } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode } from "./schema.ts";

export interface Found {
  kind: "node" | "edge";
  id: string;
  /** What matched, when it was not the name. */
  match?: { field: "type" | "description" } | { field: "property"; key: string };
}

// The accents of Latin, Greek and Cyrillic letters. Marks of other scripts change what a letter is, and stay.
const ACCENTS = /[\u0300-\u036f]/g;
// Runs of what is not ASCII, which alone needs normalizing: it is slow, and most of a model has none.
// eslint-disable-next-line no-control-regex -- the whole of ASCII
const BEYOND = /[^\x00-\x7f]+/g;

/**
 * The text without case or accents, the same for everyone whatever their language. Going through upper case brings
 * together what lower case alone keeps apart, such as "ß" and "SS".
 */
function fold(text: string): string {
  return text.replace(BEYOND, foldRun).toLowerCase();
}

// Upper then lower leaves a Greek sigma at the end of a word in its other form.
const foldRun = (run: string) =>
  run.normalize("NFKD").replace(ACCENTS, "").toUpperCase().toLowerCase().replaceAll("ς", "σ");

const wordsOf = (query: string) => fold(query).split(/\s+/).filter(Boolean);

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
    let all = `${thing.name}\n${thing.type}`;
    if ("description" in thing) all += `\n${thing.description}`;
    for (const key in thing.properties) all += `\n${key}\n${asText(thing.properties[key]!)}`;
    known = { name: fold(thing.name).split(/\s+/).filter(Boolean).join(" "), all: fold(all) };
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
    consider(`${key}\n${asText(value)}`, { field: "property", key });
  }
  if ("description" in thing) consider(thing.description, { field: "description" });
  return best;
}

interface Hit {
  kind: Found["kind"];
  thing: GraphNode | GraphEdge;
  name: string;
}

/**
 * The nodes and connections that hold every word of the text. Those whose names start with the text come first, then
 * those whose names hold it, then the rest, each in order of name.
 *
 * @param limit how many to give; `total` counts them all.
 */
export function searchGraph(graph: Graph, text: string, limit: number): { found: Found[]; total: number } {
  const words = wordsOf(text);
  if (words.length === 0) return { found: [], total: 0 };
  const phrase = words.join(" ");
  const starting: Hit[] = [];
  const holding: Hit[] = [];
  const others: Hit[] = [];

  function look(kind: Found["kind"], thing: GraphNode | GraphEdge): void {
    const { name, all } = foldedOf(thing);
    for (const word of words) if (!all.includes(word)) return;
    const rank = name.startsWith(phrase) ? starting : name.includes(phrase) ? holding : others;
    rank.push({ kind, thing, name });
  }
  for (const node of graph.nodes.values()) look("node", node);
  for (const edge of graph.edges.values()) look("edge", edge);

  const found: Found[] = [];
  for (const rank of [starting, holding, others]) {
    if (found.length >= limit) break;
    rank.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const { kind, thing, name } of rank.slice(0, limit - found.length)) {
      const missing = words.filter((word) => !name.includes(word));
      const match = missing.length > 0 ? matchOf(thing, missing) : undefined;
      found.push(match ? { kind, id: thing.id, match } : { kind, id: thing.id });
    }
  }
  return { found, total: starting.length + holding.length + others.length };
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
