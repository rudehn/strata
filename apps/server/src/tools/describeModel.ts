import type { GraphNode } from "@strata/core";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import { BRIEF, counted, linesOn, linksTo, mark, nodeTitle, quoted } from "./lines.ts";
import type { View, Workspace } from "./workspace.ts";

// The most types or property names on a line.
const MOST_NAMES = 30;

/** Each name with how often it is there, the most used first. */
function tally(names: Iterable<string>): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const unnamed = counts.get("");
  counts.delete("");
  const sorted = [...counts].sort(([a, many], [b, others]) => others - many || (a < b ? -1 : 1));
  const shown = sorted.slice(0, MOST_NAMES).map(([name, count]) => `${quoted(name, 60)} ${count}`);
  if (sorted.length > MOST_NAMES) shown.push(`and ${sorted.length - MOST_NAMES} more`);
  if (unnamed) shown.push(`none ${unnamed}`);
  return shown.join(", ") || "none";
}

function* keysOf(things: Iterable<{ properties: object }>) {
  for (const { properties } of things) yield* Object.keys(properties);
}

function describe(view: View) {
  const { graph } = view;
  const nodes = [...graph.nodes.values()];
  const edges = [...graph.edges.values()];
  const size = `${counted(nodes.length, "node")}, ${counted(edges.length, "connection")}`;
  const title = `Looked over the model: ${size}`;

  const lines = linesOn(view);
  const links = linksTo(view);
  lines.add(`model ${quoted(graph.name)}${mark(view, "")}`);
  if (graph.description && !lines.add(`description ${quoted(graph.description)}`)) {
    lines.add(`description ${quoted(graph.description, BRIEF)}`);
  }
  lines.add(size);
  if (view.proposal && view.broken === null) {
    lines.add("A proposal is open: what it would add or change is marked (proposed), and what it would remove is not shown.");
  }
  if (nodes.length === 0) return { title, text: lines.text() };
  lines.add(`node types: ${tally(nodes.map((node) => node.type))}`);
  lines.add(`connection types: ${tally(edges.map((edge) => edge.type))}`);
  lines.add(`node property names: ${tally(keysOf(nodes))}`);
  lines.add(`connection property names: ${tally(keysOf(edges))}`);

  const contents = new Map<string | null, GraphNode[]>();
  for (const node of nodes) {
    const there = contents.get(node.parentId);
    if (there) there.push(node);
    else contents.set(node.parentId, [node]);
  }
  const top = contents.get(null) ?? [];
  const line = (node: GraphNode, indent: string) => () => {
    links.node(node.id);
    const inside = contents.get(node.id)?.length;
    return `${indent}${nodeTitle(view, node)}${inside ? `, ${inside} inside` : ""}${mark(view, node.id)}`;
  };
  const two = top.flatMap((node) => [line(node, ""), ...(contents.get(node.id) ?? []).map((each) => line(each, "  "))]);

  // Two layers if they fit, and otherwise the top alone, which open_layer can give the rest of.
  const trial = linesOn(view);
  trial.addAll(lines);
  trial.add("the top two layers:");
  if (trial.addEach(two) === two.length) {
    lines.add("the top two layers:");
    lines.addEach(two);
  } else {
    lines.add("the top layer:");
    const added = lines.addEach(top.map((node) => line(node, "")));
    if (added < top.length) {
      lines.note(`${top.length - added} more lines: call open_layer with node null and from ${added}.`);
    }
  }
  return { title, text: lines.text(), links: links.all() };
}

export function describeModel(workspace: Workspace): Tool {
  return {
    name: "describe_model",
    description:
      "An overview of the open model: its size, the types and property names in use, and the nodes of its top layers. " +
      "Start here when you do not know the model yet.",
    input: z.strictObject({}),
    run: () => workspace.use(describe),
  };
}
