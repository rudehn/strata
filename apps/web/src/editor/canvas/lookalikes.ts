// A short word for each of the nodes that a list would otherwise show alike, with one name, type and place.
import type { Graph, GraphNode } from "@strata/core";
import type { Point } from "../actions.ts";
import type { Choice } from "./matching.ts";
import { compare, positions } from "./positions.ts";

// Longer than this says more than telling apart takes.
const SHORT = 40;

const short = (text: string) => {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > SHORT ? `${line.slice(0, SHORT - 1).toWellFormed()}…` : line;
};

const looks = ({ name, place, node }: Choice) => JSON.stringify([name.replaceAll(/\s+/g, " "), node.type, place]);

/** The things that may differ, the first to be tried first. Each says nothing of a node that has none. */
function criteria(nodes: readonly GraphNode[], inside: ReadonlyMap<string, number>) {
  const keys = new Set(nodes.flatMap(({ properties }) => Object.keys(properties)));
  return [
    ({ id }: GraphNode) => {
      const count = inside.get(id);
      return count ? `${count} inside` : "empty";
    },
    ...[...keys].map((key) => ({ properties }: GraphNode) => {
      // An inherited name, such as "constructor", is not a property of the node.
      const value = Object.hasOwn(properties, key) ? properties[key]!.value : undefined;
      return value === undefined ? undefined : short(`${key}: ${String(value)}`);
    }),
    ({ description }: GraphNode) => short(description) || undefined,
  ];
}

const PLURALS = new Intl.PluralRules("en", { type: "ordinal" });
const SUFFIX: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };
const ordinal = (n: number) => `${n}${SUFFIX[PLURALS.select(n)] ?? "th"}`;

/** Says where each of those that nothing else sets apart is among them. */
function byPosition(nodes: readonly GraphNode[], where: (node: GraphNode) => Point[]): [string, string][] {
  const sorted = nodes
    .map((node) => ({ id: node.id, way: where(node) }))
    .sort((a, b) => compare(a.way, b.way).order);
  const count = sorted.length;
  const steps = sorted.slice(1).map((node, index) => compare(sorted[index]!.way, node.way).along);
  if (steps.every((along) => along === undefined)) {
    return sorted.map(({ id }, index) => [id, `${index + 1} of ${count}, in the same spot`]);
  }
  const rows = steps.includes("y");
  if (count === 2) {
    return sorted.map(({ id }, index) => [id, `${(rows ? ["upper", "lower"] : ["left", "right"])[index]} of 2`]);
  }
  const from = rows ? "top" : "left";
  return sorted.map(({ id }, index) => [id, `${ordinal(index + 1)} of ${count} from the ${from}`]);
}

/**
 * Gives what marks a choice that looks like another, working it out for those alike when one of them is first asked
 * about. One that nothing sets apart is told by where it is among those like it.
 * @param source The node a connection is being made from, which is marked as such.
 */
export function markerOf(graph: Graph, choices: readonly Choice[], source?: string): (choice: Choice) => string | undefined {
  let groups: Map<string, GraphNode[]> | undefined;
  let inside: Map<string, number> | undefined;
  const where = positions(graph);
  const marks = new Map<string, string>();
  const done = new Set<string>();

  function group(): Map<string, GraphNode[]> {
    const all = new Map<string, GraphNode[]>();
    for (const choice of choices) {
      const key = looks(choice);
      const alike = all.get(key);
      if (alike) alike.push(choice.node);
      else all.set(key, [choice.node]);
    }
    return all;
  }

  function mark(alike: readonly GraphNode[]): void {
    if (!inside) {
      inside = new Map();
      for (const { parentId } of graph.nodes.values()) {
        if (parentId !== null) inside.set(parentId, (inside.get(parentId) ?? 0) + 1);
      }
    }
    let left = alike.filter(({ id }) => id !== source);
    if (left.length < alike.length) marks.set(source!, "this node");
    for (const criterion of criteria(left, inside)) {
      if (left.length < 2) break;
      const said = new Map<string | undefined, number>();
      for (const node of left) said.set(criterion(node), (said.get(criterion(node)) ?? 0) + 1);
      left = left.filter((node) => {
        const word = criterion(node);
        if (word === undefined || said.get(word)! > 1) return true;
        marks.set(node.id, word);
        return false;
      });
    }
    // One left over is set apart by the others' marks.
    if (left.length < 2) return;
    for (const [id, word] of byPosition(left, where)) marks.set(id, word);
  }

  return (choice) => {
    const key = looks(choice);
    if (!done.has(key)) {
      done.add(key);
      const alike = (groups ??= group()).get(key) ?? [];
      if (alike.length > 1) mark(alike);
    }
    return marks.get(choice.node.id);
  };
}
