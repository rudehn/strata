// A result's text: plain lines, held to a limit, with what comes from a model quoted.
import { pathTo } from "@strata/core";
import type { GraphEdge, GraphNode, PropertyValue } from "@strata/core";
import type { ToolResult } from "@strata/agent/client";
import type { View } from "./workspace.ts";

export const MAX_LINES = 200;
export const MAX_CHARACTERS = 20_000;
// Kept free for the lines that follow what may not all fit: at most this many come after it. The longest is read's, of
// what a proposal removes from each of 20 nodes, with ids that are whole where short ones would be alike.
const NOTE_LINES = 4;
const NOTE_CHARACTERS = 3500;

/** How to get back what a proposal removes: there is no change that takes back one removal. */
export const KEEP = "To keep any, call clear_proposal and propose the rest again.";

/** Whether the open proposal removes anything, which the tools that read then have to say. */
export const removes = ({ proposal }: View): boolean =>
  proposal?.operations.some(({ op }) => op === "removeNode" || op === "removeEdge") ?? false;

/** How much of a name, or of another short text, a line that lists things shows. */
export const BRIEF = 100;

// What JSON leaves as it is, and can be taken for the end of a line, turn the text around it, or not be seen at all:
// controls, line and paragraph separators, the controls of writing direction, and the invisible tags.
const UNSAFE = /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]/gu;

const unitEscaped = (unit: string) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`;

const escaped = (text: string): string =>
  // By its code units, of which a tag has two.
  JSON.stringify(text).replace(UNSAFE, (each) => each.split("").map(unitEscaped).join(""));

/** The start of a text, without half of a character at its end. */
export function start(text: string, length: number): string {
  if (text.length <= length) return text;
  const code = text.charCodeAt(length - 1);
  return text.slice(0, code >= 0xd800 && code < 0xdc00 ? length - 1 : length);
}

/**
 * Text from a model, as a JSON string, so that nothing in it can pass for a line or a word of the tool's own. A text
 * longer than `most` is cut, and its length given.
 */
export function quoted(text: string, most = Infinity): string {
  return text.length <= most ? escaped(text) : `${escaped(start(text, most))} (cut, ${text.length} characters)`;
}

/** A name as a title or an error shows it: on one line, and short. */
export function label(name: string): string {
  const line = name.replace(/\s+/g, " ").replace(UNSAFE, "").trim();
  return line.length <= 40 ? line : `${start(line, 40)}...`;
}

/** "1 node", "2 nodes". */
export const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** A line that there may or may not be room for, and the links that go with it if there is. */
export interface Item {
  line: () => string;
  link?: () => void;
}

export class Lines {
  readonly #lines: string[] = [];
  #characters = 0;

  /** Adds a line if there is room for it, and says whether there was. */
  add(line: string): boolean {
    if (!this.#fits(1, line.length + 1)) return false;
    this.note(line);
    return true;
  }

  /** Adds a line that says what was left out, which there is always room for. */
  note(line: string): void {
    this.#lines.push(line);
    this.#characters += line.length + 1;
  }

  /**
   * Adds these from the one at `from` on, and says how many were added. Each is made only when its turn comes, as there
   * can be many thousands.
   */
  addEach(items: readonly Item[], from = 0): number {
    let at = from;
    while (at < items.length && this.add(items[at]!.line())) items[at++]!.link?.();
    return Math.max(at - from, 0);
  }

  /** Adds all of these, or none of them if they do not fit. */
  addAll(items: readonly Item[]): boolean {
    const made: string[] = [];
    let characters = 0;
    for (const item of items) {
      const line = item.line();
      made.push(line);
      characters += line.length + 1;
      if (!this.#fits(made.length, characters)) return false;
    }
    for (const line of made) this.note(line);
    for (const item of items) item.link?.();
    return true;
  }

  #fits(lines: number, characters: number): boolean {
    return (
      this.#lines.length + lines <= MAX_LINES - NOTE_LINES &&
      this.#characters + characters <= MAX_CHARACTERS - NOTE_CHARACTERS
    );
  }

  text(): string {
    return this.#lines.join("\n");
  }
}

/** The lines of a result that reads the model, which first say so if the proposal is not on it. */
export function linesOn(view: View): Lines {
  const lines = new Lines();
  if (view.broken !== null) {
    lines.add(`The open proposal no longer fits the model: ${view.broken} This is the model without it.`);
  }
  return lines;
}

/** A type as it follows a name: quoted like all text from a model, so that none can pass for the mark below. */
export const typeOf = (type: string): string => (type === "" ? "" : ` (${quoted(type, BRIEF)})`);

export const mark = (view: View, id: string): string => (view.proposed(id) ? " (proposed)" : "");

/** A node as another line mentions it. */
export const nodeRef = (view: View, node: GraphNode, most = BRIEF): string =>
  `node ${view.names.short(node.id)} ${quoted(node.name, most)}`;

export function nodeTitle(view: View, node: GraphNode, most = BRIEF): string {
  return nodeRef(view, node, most) + typeOf(node.type);
}

export function placed(view: View, node: GraphNode, most = BRIEF): string {
  const place = node.x === null || node.y === null ? "with no place" : `at ${node.x},${node.y}`;
  return `${nodeTitle(view, node, most)} ${place} size ${node.width}x${node.height}`;
}

/** The names of the containers, outermost first. Of a very deep place, only the nearest. */
export function whereIs(view: View, parentId: string | null): string {
  if (parentId === null) return "at the top";
  const path = pathTo(view.graph, parentId);
  const names = path.slice(-4).map((node) => quoted(node.name, 40));
  return `in ${path.length > 4 ? "... / " : ""}${names.join(" / ")}`;
}

/** A connection without its ends. */
export const connectionTitle = (view: View, edge: GraphEdge, most = BRIEF): string =>
  `connection ${view.names.short(edge.id)}${typeOf(edge.type)}${edge.name ? ` ${quoted(edge.name, most)}` : ""}`;

/** The color and pattern that were chosen, if any were. */
export const looks = ({ color, pattern }: GraphEdge): string =>
  `${color ? `, color ${color}` : ""}${pattern ? `, pattern ${pattern}` : ""}`;

/** A connection with both its ends, which are shown as given or else by their id and name. */
export function connectionLine(view: View, edge: GraphEdge, source?: string, target?: string): string {
  const end = (id: string) => nodeRef(view, view.graph.nodes.get(id)!);
  const ends = `from ${source ?? end(edge.sourceId)} to ${target ?? end(edge.targetId)}`;
  return `${connectionTitle(view, edge)}: ${ends}${looks(edge)}`;
}

export function valueShown(value: PropertyValue, most = Infinity): string {
  if (value.kind === "number" || value.kind === "boolean") return String(value.value);
  const text = quoted(value.value, most);
  return value.kind === "text" ? text : `${value.kind} ${text}`;
}

export type Links = ReturnType<typeof linksTo>;

/** What a result mentions, for people to go to. */
export function linksTo(view: View) {
  const found = new Map<string, NonNullable<ToolResult["links"]>[number]>();
  const add = (kind: "node" | "connection", id: string, name: string) => {
    if (found.size < MAX_LINES) found.set(id, { kind, id, name });
  };
  return {
    node(id: string): void {
      const node = view.graph.nodes.get(id);
      if (node) add("node", id, node.name || "unnamed");
    },
    connection(id: string): void {
      const edge = view.graph.edges.get(id);
      if (edge) add("connection", id, edge.name || edge.type || "connection");
    },
    all: () => [...found.values()],
  };
}
