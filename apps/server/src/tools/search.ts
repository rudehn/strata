import { fold, searchGraph } from "@strata/core";
import type { Found, Graph, GraphEdge, GraphNode } from "@strata/core";
import { ToolError } from "@strata/agent";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import { connectionLine, KEEP, label, linesOn, linksTo, mark, placed, quoted, whereIs } from "./lines.ts";
import type { Item } from "./lines.ts";
import type { View, Workspace } from "./workspace.ts";

const DEFAULT_LIMIT = 20;
const MOST = 100;

const input = z.strictObject({
  text: z
    .string()
    .max(500)
    .describe('Words that must all be in the name, type, description or properties. "" to list by type or place.'),
  inside: z.string().optional().describe("The id of a node, to search only what is inside it, at any depth."),
  type: z.string().optional().describe("Only nodes and connections of this type."),
  limit: z.int().min(1).max(MOST).optional().describe(`How many to give, ${DEFAULT_LIMIT} unless said.`),
});

/** Whether a node is inside another, at any depth, each worked out once. */
function isInside(graph: Graph, container: string): (id: string) => boolean {
  const known = new Map([[container, true]]);
  const within = (start: string): boolean => {
    const below: string[] = [];
    let id: string | null = start;
    while (id !== null && !known.has(id)) {
      below.push(id);
      id = graph.nodes.get(id)!.parentId;
    }
    const inside = id !== null && known.get(id)!;
    for (const each of below) known.set(each, inside);
    return inside;
  };
  return (id) => id !== container && within(id);
}

/** The part of a model that a search looks in: connections with either end inside the node, and of the type. */
function narrowed(graph: Graph, container: string | undefined, type: string | undefined): Graph {
  if (container === undefined && type === undefined) return graph;
  const inside = container === undefined ? () => true : isInside(graph, container);
  const wanted = type === undefined ? undefined : fold(type);
  const typed = (thing: GraphNode | GraphEdge) => wanted === undefined || fold(thing.type) === wanted;
  return {
    ...graph,
    nodes: new Map([...graph.nodes].filter(([id, node]) => typed(node) && inside(id))),
    edges: new Map(
      [...graph.edges].filter(([, edge]) => typed(edge) && (inside(edge.sourceId) || inside(edge.targetId))),
    ),
  };
}

const collator = new Intl.Collator("en", { numeric: true });

/** Everything there, by name with the unnamed last. */
function everything(graph: Graph, limit: number): { found: Found[]; total: number } {
  const all = [
    ...[...graph.nodes.values()].map((thing) => ({ kind: "node" as const, thing })),
    ...[...graph.edges.values()].map((thing) => ({ kind: "edge" as const, thing })),
  ].sort(
    (a, b) => Number(!a.thing.name) - Number(!b.thing.name) || collator.compare(a.thing.name, b.thing.name),
  );
  return { found: all.slice(0, limit).map(({ kind, thing }) => ({ kind, id: thing.id })), total: all.length };
}

/** Of a part of the stored model, what the proposal removes. */
function removedOf({ graph }: View, part: Graph): Graph {
  return {
    ...part,
    nodes: new Map([...part.nodes].filter(([id]) => !graph.nodes.has(id))),
    edges: new Map([...part.edges].filter(([id]) => !graph.edges.has(id))),
  };
}

/** How much of what the proposal removes the search would have found. */
function removedFound(view: View, text: string, container: string | undefined, type: string | undefined): number {
  if (!view.proposal?.operations.some(({ op }) => op === "removeNode" || op === "removeEdge")) return 0;
  // Inside by where things are as stored, as what is removed is no longer anywhere else.
  const gone = removedOf(view, narrowed(view.base, container, type));
  // Only the count is wanted.
  return text ? searchGraph(gone, text, 0).total : everything(gone, 0).total;
}

const matched = (match: Found["match"]) => {
  if (!match) return "";
  return match.field === "property" ? `, matched property ${quoted(match.key, 60)}` : `, matched its ${match.field}`;
};

function look(view: View, given: z.infer<typeof input>) {
  const text = given.text.trim();
  if (!text && given.type === undefined && given.inside === undefined) {
    throw new ToolError("Give some text to look for, or a type or a node to look inside.");
  }
  const container = given.inside === undefined ? undefined : view.names.find(given.inside, "node").id;
  const within = narrowed(view.graph, container, given.type);
  const limit = given.limit ?? DEFAULT_LIMIT;
  const { found, total } = text ? searchGraph(within, text, limit) : everything(within, limit);

  const links = linksTo(view);
  const items = found.map(({ kind, id, match }): Item => {
    if (kind === "edge") {
      return {
        line: () => connectionLine(view, view.graph.edges.get(id)!) + matched(match) + mark(view, id),
        link: () => links.connection(id),
      };
    }
    const node = view.graph.nodes.get(id)!;
    return {
      line: () => `${placed(view, node)}, ${whereIs(view, node.parentId)}${matched(match)}${mark(view, id)}`,
      link: () => links.node(id),
    };
  });
  // How many are shown is known only once they are in, and is said first.
  const trial = linesOn(view);
  // As long as that line can be.
  trial.add(" ".repeat(150));
  const shown = trial.addEach(items.map(({ line }) => ({ line })));
  const lines = linesOn(view);
  // Asking for more helps only if the limit, not the room, is what held them back, and it can still be raised.
  const more = shown === found.length && limit < MOST ? "ask for more with limit, or " : "";
  lines.add(
    shown < total ? `${total} found, ${shown} shown: ${more}narrow it with text, type or inside` : `${total} found`,
  );
  lines.addEach(items.slice(0, shown));
  const removed = removedFound(view, text, container, given.type);
  if (removed > 0) {
    const are = removed === 1 ? "is" : "are";
    lines.note(`${removed} more that would be found ${are} removed by the open proposal and not shown. ${KEEP}`);
  }

  let asked: string;
  if (text) asked = `Searched for "${label(text)}"`;
  else if (given.type !== undefined) asked = `Listed type "${label(given.type)}"`;
  else asked = `Listed what is inside "${label(view.graph.nodes.get(container!)!.name)}"`;
  return { title: `${asked}: ${total} found`, text: lines.text(), links: links.all() };
}

export function search(workspace: Workspace): Tool<z.infer<typeof input>> {
  return {
    name: "search",
    description:
      "Finds nodes and connections by their text, type or properties, anywhere in the model or inside one node.",
    input,
    run: (given) => workspace.use((view) => look(view, given)),
  };
}
