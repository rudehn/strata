import { connectionsFromInsideEach } from "@strata/core";
import type { FromInside, GraphEdge, GraphNode, Properties, PropertyValue } from "@strata/core";
import { ToolError } from "@strata/agent";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import {
  connectionLine,
  connectionTitle,
  counted,
  KEEP,
  label,
  linesOn,
  linksTo,
  mark,
  nodeRef,
  nodeTitle,
  placed,
  quoted,
  removes,
  start,
  typeOf,
  valueShown,
  whereIs,
} from "./lines.ts";
import type { Item, Links } from "./lines.ts";
import type { View, Workspace } from "./workspace.ts";

// A text that takes more than this once quoted, which only one full of control characters does, is given in parts of so
// many characters, each of which fits in a result however it is quoted.
const LONGEST_LINE = 12_000;
const PART = 2000;

const input = z.strictObject({
  ids: z.array(z.string()).min(1).max(20).describe("The ids of nodes or connections."),
  from: z
    .int()
    .nonnegative()
    .optional()
    .describe("How many lines to leave out, to read on in one thing. A result that leaves some out says what to call."),
});

/** A text after its label, whole. A label of a property ends in a colon. */
function textItems(label: string, colon: string, kind: PropertyValue["kind"], text: string): Item[] {
  const before = kind === "text" ? "" : `${kind} `;
  if (quoted(text).length <= LONGEST_LINE) return [{ line: () => `  ${label}${colon} ${before}${quoted(text)}` }];
  const parts: string[] = [];
  for (let at = 0; at < text.length; at += parts.at(-1)!.length) parts.push(start(text.slice(at), PART));
  return parts.map((part, index) => ({
    line: () => `  ${label}, part ${index + 1} of ${parts.length}: ${before}${quoted(part)}`,
  }));
}

const propertyItems = (properties: Properties): Item[] =>
  Object.entries(properties).flatMap(([key, value]) => {
    const label = `property ${quoted(key)}`;
    if (value.kind !== "number" && value.kind !== "boolean") return textItems(label, ":", value.kind, value.value);
    return [{ line: () => `  ${label}: ${valueShown(value)}` }];
  });

/** A line about a connection, which brings links to it and to both its ends. */
function connectionItem(links: Links, edge: GraphEdge, line: () => string): Item {
  return {
    line,
    link: () => {
      links.connection(edge.id);
      links.node(edge.sourceId);
      links.node(edge.targetId);
    },
  };
}

function aboutNode(
  view: View,
  links: Links,
  node: GraphNode,
  contents: readonly GraphNode[],
  own: readonly GraphEdge[],
  fromInside: readonly FromInside[],
): Item[] {
  const { graph, names } = view;
  const end = (id: string) => (id === node.id ? "this" : nodeRef(view, graph.nodes.get(id)!));
  const directly = () => (node.parentId === null ? "" : ` (directly in node ${names.short(node.parentId)})`);
  const count = contents.length > 0 ? `, ${contents.length} inside` : "";
  return [
    { line: () => `${placed(view, node, Infinity)}${count}${mark(view, node.id)}`, link: () => links.node(node.id) },
    { line: () => `  ${whereIs(view, node.parentId)}${directly()}` },
    ...(node.description ? textItems("description", "", "text", node.description) : []),
    ...propertyItems(node.properties),
    ...contents.map((child) => ({
      line: () => `  inside: ${nodeTitle(view, child)}${mark(view, child.id)}`,
      link: () => links.node(child.id),
    })),
    ...own.map((edge) =>
      connectionItem(
        links,
        edge,
        () => `  ${connectionLine(view, edge, end(edge.sourceId), end(edge.targetId))}${mark(view, edge.id)}`,
      ),
    ),
    ...fromInside.map(({ edge }) =>
      connectionItem(links, edge, () => `  from inside: ${connectionLine(view, edge)}${mark(view, edge.id)}`),
    ),
  ];
}

function aboutConnection(view: View, links: Links, edge: GraphEdge): Item[] {
  const end = (id: string) => {
    const node = view.graph.nodes.get(id)!;
    return `${nodeRef(view, node)}${typeOf(node.type)}`;
  };
  const first = () =>
    `${connectionTitle(view, edge, Infinity)}: from ${end(edge.sourceId)} to ${end(edge.targetId)}${mark(view, edge.id)}`;
  return [
    connectionItem(links, edge, first),
    { line: () => `  color ${edge.color ?? "automatic"}, pattern ${edge.pattern ?? "automatic"}` },
    ...propertyItems(edge.properties),
  ];
}

/** That the proposal takes something from what these nodes hold or connect to, or "" if it takes nothing. */
function removedAbout(view: View, ids: readonly string[]): string {
  const { base, graph, names } = view;
  if (!removes(view)) return "";
  // A node that the proposal adds has lost nothing.
  const stored = ids.filter((id) => base.nodes.has(id));
  const nodes = new Map(stored.map((id) => [id, 0]));
  const connections = new Map(stored.map((id) => [id, 0]));
  const count = (counts: Map<string, number>, id: string | null) => {
    const found = id === null ? undefined : counts.get(id);
    if (found !== undefined) counts.set(id!, found + 1);
  };
  for (const node of base.nodes.values()) if (!graph.nodes.has(node.id)) count(nodes, node.parentId);
  for (const edge of base.edges.values()) {
    if (graph.edges.has(edge.id)) continue;
    count(connections, edge.sourceId);
    if (edge.targetId !== edge.sourceId) count(connections, edge.targetId);
  }
  for (const [id, found] of connectionsFromInsideEach(base, stored)) {
    for (const { edge } of found) if (!graph.edges.has(edge.id)) count(connections, id);
  }

  const each = stored.flatMap((id) => {
    const what = [
      nodes.get(id) && `${counted(nodes.get(id)!, "node")} inside`,
      connections.get(id) && counted(connections.get(id)!, "connection"),
    ]
      .filter(Boolean)
      .join(" and ");
    return what ? [`${what} of node ${names.short(id)}`] : [];
  });
  if (each.length === 0) return "";
  return `The open proposal removes, and so does not show: ${each.join("; ")}. ${KEEP}`;
}

function readAll(view: View, given: z.infer<typeof input>) {
  const { graph, names } = view;
  // Each once, however often and however it was named.
  const asked = new Map(given.ids.map((each) => names.find(each)).map(({ id, kind }) => [id, kind]));
  const from = given.from ?? 0;
  if (from > 0 && asked.size > 1) throw new ToolError("With from, give one id: the one to read on in.");

  // One pass over the model for all the nodes asked for.
  const contents = new Map<string, GraphNode[]>([...asked.keys()].map((id) => [id, []]));
  const connections = new Map<string, GraphEdge[]>([...asked.keys()].map((id) => [id, []]));
  for (const node of graph.nodes.values()) if (node.parentId !== null) contents.get(node.parentId)?.push(node);
  for (const edge of graph.edges.values()) {
    connections.get(edge.sourceId)?.push(edge);
    if (edge.targetId !== edge.sourceId) connections.get(edge.targetId)?.push(edge);
  }
  const fromInside = connectionsFromInsideEach(graph, [...asked.keys()]);

  const links = linksTo(view);
  const called: string[] = [];
  const things = [...asked].map(([id, kind]) => {
    if (kind === "node") {
      const node = graph.nodes.get(id)!;
      called.push(node.name || "unnamed");
      return { id, items: aboutNode(view, links, node, contents.get(id)!, connections.get(id)!, fromInside.get(id)!) };
    }
    const edge = graph.edges.get(id)!;
    called.push(edge.name || edge.type || "connection");
    return { id, items: aboutConnection(view, links, edge) };
  });

  // The first is shown as far as there is room, so that every call gets somewhere, and the others whole or not at all.
  const [first, ...others] = things;
  const lines = linesOn(view);
  const { length } = first!.items;
  if (from > 0 && from >= length) lines.add(`Nothing from ${from} on: there are ${length} lines.`);
  const next = from + lines.addEach(first!.items, from);
  const left = others.filter(({ items }) => !lines.addAll(items)).map(({ id }) => names.short(id));
  if (next < length) {
    const short = names.short(first!.id);
    lines.note(`${counted(length - next, "more line")} about ${short}: call read with ids ["${short}"] and from ${next}.`);
  }
  if (left.length > 0) lines.note(`Not shown for want of room: call read with ids ${JSON.stringify(left)}.`);
  const gone = removedAbout(
    view,
    [...asked].flatMap(([id, kind]) => (kind === "node" ? [id] : [])),
  );
  if (gone) lines.note(gone);

  const quotedNames = called.map((name) => `"${label(name)}"`);
  return {
    title: `Read ${quotedNames.length > 2 ? `${quotedNames.length} things` : quotedNames.join(" and ")}`,
    text: lines.text(),
    links: links.all(),
  };
}

export function read(workspace: Workspace): Tool<z.infer<typeof input>> {
  return {
    name: "read",
    description:
      "Everything about up to 20 nodes or connections: descriptions, properties, what is inside, and what they " +
      "connect to, also from inside them.",
    input,
    run: (given) => workspace.use((view) => readAll(view, given)),
  };
}
