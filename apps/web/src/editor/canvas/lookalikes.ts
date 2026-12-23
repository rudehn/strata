// A short word for each of the nodes that a list would otherwise show alike, with one name, type and place.
import type { Graph, GraphNode } from "@strata/core";
import type { Choice } from "./matching.ts";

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

/**
 * What marks each choice that looks like another. One that nothing sets apart is numbered among those like it.
 * @param source The node a connection is being made from, which is marked as such.
 */
export function marksOf(graph: Graph, choices: readonly Choice[], source?: string): ReadonlyMap<string, string> {
  const groups = new Map<string, GraphNode[]>();
  for (const choice of choices) {
    const key = looks(choice);
    const group = groups.get(key);
    if (group) group.push(choice.node);
    else groups.set(key, [choice.node]);
  }
  const alike = [...groups.values()].filter((group) => group.length > 1);
  const marks = new Map<string, string>();
  if (alike.length === 0) return marks;

  const inside = new Map<string, number>();
  for (const { parentId } of graph.nodes.values()) {
    if (parentId !== null) inside.set(parentId, (inside.get(parentId) ?? 0) + 1);
  }
  for (const group of alike) {
    let left = group.filter(({ id }) => id !== source);
    if (left.length < group.length) marks.set(source!, "this node");
    for (const criterion of criteria(left, inside)) {
      if (left.length < 2) break;
      const said = new Map<string | undefined, number>();
      for (const node of left) said.set(criterion(node), (said.get(criterion(node)) ?? 0) + 1);
      left = left.filter((node) => {
        const mark = criterion(node);
        if (mark === undefined || said.get(mark)! > 1) return true;
        marks.set(node.id, mark);
        return false;
      });
    }
    // One left over is set apart by the others' marks.
    if (left.length < 2) continue;
    for (const [index, { id }] of left.entries()) marks.set(id, `${index + 1} of ${left.length}`);
  }
  return marks;
}
