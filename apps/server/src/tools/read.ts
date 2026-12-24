import { connectionsFromInsideEach } from "@strata/core";
import type { FromInside, GraphEdge, GraphNode, Properties } from "@strata/core";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import {
  connectionLine,
  connectionTitle,
  label,
  linesOn,
  linksTo,
  Lines,
  mark,
  nodeRef,
  nodeTitle,
  placed,
  quoted,
  typeOf,
  valueShown,
  whereIs,
} from "./lines.ts";
import type { View, Workspace } from "./workspace.ts";

// How many of a node's contents, connections and connections from inside are listed.
const MOST_CONTENTS = 20;
const MOST_CONNECTIONS = 50;
// What a text is cut to when it does not fit whole.
const CUT = 200;

const input = z.strictObject({
  ids: z.array(z.string()).min(1).max(20).describe("The ids of nodes or connections."),
});

/** What one thing has to say, which counts what there was no room for. */
function block() {
  const lines = new Lines();
  let missed = 0;
  return {
    lines,
    /** Adds the line, or else the shorter one. */
    add(line: string, shorter?: () => string): void {
      if (!lines.add(line) && !(shorter && lines.add(shorter()))) missed += 1;
    },
    end(): Lines {
      if (missed > 0) lines.note(`  ${missed} more lines about this one do not fit.`);
      return lines;
    },
  };
}

type Block = ReturnType<typeof block>;

function properties(into: Block, given: Properties): void {
  for (const [key, value] of Object.entries(given)) {
    const line = (most: number) => `  property ${quoted(key)}: ${valueShown(value, most)}`;
    into.add(line(Infinity), () => line(CUT));
  }
}

/** Adds at most so many, and says how many more there are. */
function some<T>(into: Block, items: readonly T[], most: number, line: (item: T) => string, more: string): void {
  for (const item of items.slice(0, most)) into.add(line(item));
  if (items.length > most) into.add(`  ${items.length - most} more ${more}`);
}

function aboutNode(
  view: View,
  node: GraphNode,
  contents: readonly GraphNode[],
  own: readonly GraphEdge[],
  fromInside: readonly FromInside[],
) {
  const { graph, names } = view;
  const about = block();
  const count = contents.length > 0 ? `, ${contents.length} inside` : "";
  about.add(`${placed(view, node, Infinity)}${count}${mark(view, node.id)}`);
  const directly = node.parentId === null ? "" : ` (directly in node ${names.short(node.parentId)})`;
  about.add(`  ${whereIs(view, node.parentId)}${directly}`);
  if (node.description) {
    about.add(`  description ${quoted(node.description)}`, () => `  description ${quoted(node.description, CUT)}`);
  }
  properties(about, node.properties);
  some(
    about,
    contents,
    MOST_CONTENTS,
    (child) => `  inside: ${nodeTitle(view, child)}${mark(view, child.id)}`,
    "inside: open_layer with this node lists them",
  );

  const end = (id: string) => (id === node.id ? "this" : nodeRef(view, graph.nodes.get(id)!));
  some(
    about,
    own,
    MOST_CONNECTIONS,
    (edge) => `  ${connectionLine(view, edge, end(edge.sourceId), end(edge.targetId))}${mark(view, edge.id)}`,
    "connections: open_layer on its layer lists them",
  );
  some(
    about,
    fromInside,
    MOST_CONNECTIONS,
    ({ edge }) => `  from inside: ${connectionLine(view, edge)}${mark(view, edge.id)}`,
    "from inside: open_layer with this node shows them",
  );
  return about.end();
}

function aboutConnection(view: View, edge: GraphEdge) {
  const about = block();
  const end = (id: string) => {
    const node = view.graph.nodes.get(id)!;
    return `${nodeRef(view, node)}${typeOf(node.type)}`;
  };
  about.add(
    `${connectionTitle(view, edge, Infinity)}: from ${end(edge.sourceId)} to ${end(edge.targetId)}${mark(view, edge.id)}`,
  );
  about.add(`  color ${edge.color ?? "automatic"}, pattern ${edge.pattern ?? "automatic"}`);
  properties(about, edge.properties);
  return about.end();
}

function readAll(view: View, given: z.infer<typeof input>) {
  const { graph, names } = view;
  // Each once, however often and however it was named.
  const asked = new Map(given.ids.map((each) => names.find(each)).map(({ id, kind }) => [id, kind]));

  // One pass over the model for all the nodes asked for.
  const contents = new Map<string, GraphNode[]>([...asked.keys()].map((id) => [id, []]));
  const connections = new Map<string, GraphEdge[]>([...asked.keys()].map((id) => [id, []]));
  for (const node of graph.nodes.values()) if (node.parentId !== null) contents.get(node.parentId)?.push(node);
  for (const edge of graph.edges.values()) {
    connections.get(edge.sourceId)?.push(edge);
    if (edge.targetId !== edge.sourceId) connections.get(edge.targetId)?.push(edge);
  }

  const fromInside = connectionsFromInsideEach(graph, [...asked.keys()]);

  const lines = linesOn(view);
  const links = linksTo(view);
  const called: string[] = [];
  const left: string[] = [];
  for (const [id, kind] of asked) {
    if (kind === "node") {
      const node = graph.nodes.get(id)!;
      called.push(node.name || "unnamed");
      if (lines.addAll(aboutNode(view, node, contents.get(id)!, connections.get(id)!, fromInside.get(id)!))) {
        links.node(id);
        for (const each of contents.get(id)!.slice(0, MOST_CONTENTS)) links.node(each.id);
        for (const edge of connections.get(id)!.slice(0, MOST_CONNECTIONS)) {
          links.connection(edge.id);
          links.node(edge.sourceId);
          links.node(edge.targetId);
        }
        for (const { edge, insideId, outsideId } of fromInside.get(id)!.slice(0, MOST_CONNECTIONS)) {
          links.connection(edge.id);
          links.node(insideId);
          links.node(outsideId);
        }
        continue;
      }
    } else {
      const edge = graph.edges.get(id)!;
      called.push(edge.name || edge.type || "connection");
      if (lines.addAll(aboutConnection(view, edge))) {
        links.connection(id);
        links.node(edge.sourceId);
        links.node(edge.targetId);
        continue;
      }
    }
    left.push(names.short(id));
  }
  if (left.length > 0) lines.note(`Not shown for want of room: ${left.join(", ")}. Read them in another call.`);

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
