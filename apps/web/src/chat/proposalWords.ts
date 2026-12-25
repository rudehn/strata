// The words of a proposal's card: what it would do in each layer it touches, and what has changed since it was made.
import { changesTo, proposalSummary } from "@strata/core";
import type { Counts, Graph, GraphEdge, LayerId, LayerSummary, Standing } from "@strata/core";
import { nameOf } from "../editor/actions.ts";
import { pathThrough } from "../editor/layer.ts";

export interface LayerLineOf {
  layer: LayerId;
  text: string;
  /** The nodes to bring into view there. */
  ids: string[];
}

export interface Summary {
  layers: LayerLineOf[];
  /** Set where the model's own name or description would change, which are in no layer. */
  model?: string;
  /** All that would go, where the lines have it in more than one place, or where it is asked for. */
  goes?: string;
}

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** "2 nodes and 1 connection", leaving out what there is none of. */
const things = (nodes: number, connections: number) =>
  [nodes > 0 && counted(nodes, "node"), connections > 0 && counted(connections, "connection")]
    .filter(Boolean)
    .join(" and ");

const DONE = ["added", "changed", "moved", "removed"] as const satisfies readonly (keyof Counts)[];

const whatIsDone = ({ nodes, edges }: LayerSummary) =>
  DONE.filter((done) => nodes[done] + edges[done] > 0)
    .map((done) => `${things(nodes[done], edges[done])} ${done}`)
    .join(", ");

/**
 * The names from the top down to a node, which may be one that only the proposal has. Far down, only the last two, as
 * the line would else be mostly the way there.
 */
function wayOf(graph: Graph, proposed: Graph, layer: LayerId): string {
  const names = pathThrough(graph, proposed, layer).map(nameOf);
  return (names.length > 2 ? ["…", ...names.slice(-2)] : names).join(" / ");
}

/** The nodes that each layer's line is about, and the ends of its connections. */
function touchedIn(graph: Graph, proposed: Graph): Map<LayerId, Set<string>> {
  const layers = new Map<LayerId, Set<string>>();
  const touch = (layer: LayerId, ...ids: string[]) => {
    let touched = layers.get(layer);
    if (!touched) layers.set(layer, (touched = new Set()));
    for (const id of ids) touched.add(id);
  };
  const touchEdge = (of: Graph, edge: GraphEdge) =>
    touch(of.nodes.get(edge.sourceId)!.parentId, edge.sourceId, edge.targetId);
  for (const node of proposed.nodes.values()) {
    const was = graph.nodes.get(node.id);
    if (!was || changesTo(was, node)) touch(node.parentId, node.id);
  }
  for (const node of graph.nodes.values()) if (!proposed.nodes.has(node.id)) touch(node.parentId, node.id);
  for (const edge of proposed.edges.values()) {
    const was = graph.edges.get(edge.id);
    if (!was || changesTo(was, edge)) touchEdge(proposed, edge);
  }
  for (const edge of graph.edges.values()) if (!proposed.edges.has(edge.id)) touchEdge(graph, edge);
  return layers;
}

function ofTheModel(graph: Graph, proposed: Graph): string | undefined {
  const renamed = proposed.name !== graph.name;
  const described = proposed.description !== graph.description;
  if (renamed) return `The model: renamed to “${proposed.name}”${described ? ", and its description changed" : ""}`;
  return described ? "The model: description changed" : undefined;
}

/** @param total Whether to say all that would go even where one line has it. */
export function summaryOf(graph: Graph, proposed: Graph, total = false): Summary {
  const summary = proposalSummary(graph, proposed);
  const touched = touchedIn(graph, proposed);
  // The top first, and then by name, so that the lines keep their places while the proposal is added to.
  const layers = summary
    .map((each) => ({ each, path: pathThrough(graph, proposed, each.layer).map(nameOf).join("\n") }))
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(({ each }) => ({
      layer: each.layer,
      text: `${each.layer === null ? "At the top" : `In ${wayOf(graph, proposed, each.layer)}`}: ${whatIsDone(each)}`,
      ids: [...(touched.get(each.layer) ?? [])],
    }));
  const gone = summary.filter(({ nodes, edges }) => nodes.removed + edges.removed > 0);
  const all = (of: "nodes" | "edges") => gone.reduce((sum, each) => sum + each[of].removed, 0);
  return {
    layers,
    model: ofTheModel(graph, proposed),
    goes:
      gone.length > (total ? 0 : 1)
        ? `${things(all("nodes"), all("edges"))} would be removed in all, with everything inside.`
        : undefined,
  };
}

type Change = Extract<Standing, { state: "changed" }>["changes"][number];

export interface ChangeLine {
  kind: Change["kind"];
  id: string;
  text: string;
}

const PROPERTY = "properties.";
const FIELDS: Record<string, string> = {
  parentId: "container",
  x: "place",
  y: "place",
  width: "size on the canvas",
  height: "size on the canvas",
  sourceId: "ends",
  targetId: "ends",
  pattern: "line pattern",
};
const fieldWord = (field: string) =>
  field.startsWith(PROPERTY) ? field.slice(PROPERTY.length) : (FIELDS[field] ?? field);

const listed = (words: string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

export function connectionName(graph: Graph, id: string): string {
  const edge = graph.edges.get(id)!;
  return edge.name.trim() || `${nameOf(graph.nodes.get(edge.sourceId))} to ${nameOf(graph.nodes.get(edge.targetId))}`;
}

/** A line for each thing that is not as it was, with what of it. */
export function changedOf(graph: Graph, changes: readonly Change[]): ChangeLine[] {
  const byThing = new Map<string, { kind: Change["kind"]; id: string; words: Set<string>; removed: boolean }>();
  for (const { kind, id, field } of changes) {
    const key = `${kind}:${id}`;
    let thing = byThing.get(key);
    if (!thing) byThing.set(key, (thing = { kind, id, words: new Set(), removed: false }));
    // Without a field it is what would be removed.
    if (field === undefined) thing.removed = true;
    else thing.words.add(fieldWord(field));
  }
  return [...byThing.values()].map(({ kind, id, words, removed }) => {
    if (kind === "model") return { kind, id, text: `The model: ${listed([...words])}` };
    const name = kind === "node" ? nameOf(graph.nodes.get(id)) : connectionName(graph, id);
    if (!removed) return { kind, id, text: `${name}: ${listed([...words])}` };
    const what = kind === "node" ? "it or something in it" : "it";
    return { kind, id, text: `${name}, which would be removed: ${what} has changed` };
  });
}
