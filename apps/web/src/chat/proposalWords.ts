// The words of a proposal's card: what it would do in each layer it touches, and what has changed since it was made.
import { changesTo, MODEL_FIELDS, proposalSummary } from "@strata/core";
import type { Counts, Graph, GraphEdge, GraphNode, LayerId, LayerSummary, PropertyValue, RecordChanges, Standing } from "@strata/core";
import { nameOf } from "../editor/actions.ts";
import { pathThrough } from "../editor/layer.ts";

/** One value of one thing, as it would be. */
export interface ValueLine {
  key: string;
  /** The thing, as the canvas names it now. */
  name: string;
  /** The name of the property that would change, which is as much from outside as the thing's own. */
  property?: string;
  lead: string;
  /** What it would be, or nothing where the lead says it all, as of a value taken away. */
  value?: string;
}

export interface LayerLineOf {
  layer: LayerId;
  text: string;
  /** The nodes to bring into view there. */
  ids: string[];
  /** What the changed things there would become. */
  values: ValueLine[];
}

export interface Summary {
  layers: LayerLineOf[];
  /** What the model's own name and description would become, which are in no layer. */
  model: ValueLine[];
  /** All that would go, where the lines have it in more than one place, or where it is asked for. */
  goes?: string;
}

/**
 * A text from outside, with the marks that would turn the order of what stands round it, or within it, shown instead
 * of obeyed.
 */
const plain = (text: string) =>
  text.replace(/[\u202A-\u202E\u2066-\u2069]/g, (mark) => `[U+${mark.charCodeAt(0).toString(16).toUpperCase()}]`);

/** A name from outside, which is also kept from starting a line that would read as one of the card's own. */
const oneLine = (text: string) => plain(text).replace(/[\s\u0085]+/g, " ");

const named = (node: GraphNode | undefined) => oneLine(nameOf(node));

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
  const names = pathThrough(graph, proposed, layer).map(named);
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
  oneLine(field.startsWith(PROPERTY) ? field.slice(PROPERTY.length) : (FIELDS[field] ?? field));

/** What a field would hold, or that it would hold nothing. Only a description has lines of its own to keep. */
function becomes(key: string, name: string, word: string, value: string | number | boolean | null): ValueLine {
  if (value === null || value === "") return { key, name, lead: `${word} is taken away` };
  const text = String(value);
  return { key, name, lead: `${word} becomes`, value: word === "description" ? plain(text) : oneLine(text) };
}

/** As becomes, for a property, whose name is apart from the words round it. */
function propertyBecomes(key: string, name: string, property: string, value: PropertyValue | null): ValueLine {
  const gone = value === null || value.value === "";
  return {
    key,
    name,
    property: oneLine(property),
    lead: gone ? "is taken away" : "becomes",
    ...(!gone && { value: plain(String(value.value)) }),
  };
}

// The order that the values of one thing are said in.
const SAID = ["name", "type", "description", "parentId", "width", "height", "color", "pattern", "sourceId", "targetId"];

/** The values of one node or connection that would change. A new place on the same layer is shown on the canvas. */
function valuesOf<T extends GraphNode | GraphEdge>(
  id: string,
  name: string,
  changes: RecordChanges<T>,
  also: (field: string) => ValueLine | undefined,
): ValueLine[] {
  const set = Object.entries(changes.set ?? {}).sort(([a], [b]) => SAID.indexOf(a) - SAID.indexOf(b));
  const fields = set.flatMap(([field, value]): ValueLine[] => {
    if (field === "x" || field === "y") return [];
    const other = also(field);
    if (other) return [other];
    return FIELDS[field] === "ends" || field === "width" || field === "height"
      ? []
      : [becomes(`${id}:${field}`, name, fieldWord(field), value as string | null)];
  });
  const properties = Object.entries(changes.properties ?? {}).map(([property, value]: [string, PropertyValue | null]) =>
    propertyBecomes(`${id}:${PROPERTY}${property}`, name, property, value),
  );
  return [...fields, ...properties];
}

function nodeValues(graph: Graph, proposed: Graph, was: GraphNode, node: GraphNode): ValueLine[] {
  const changes = changesTo(was, node);
  if (!changes) return [];
  const name = named(was);
  let sized = false;
  return valuesOf(node.id, name, changes, (field) => {
    if (field === "parentId") {
      const into = node.parentId;
      return into === null
        ? { key: `${node.id}:${field}`, name, lead: "moves to the top" }
        : { key: `${node.id}:${field}`, name, lead: "moves into", value: named(proposed.nodes.get(into) ?? graph.nodes.get(into)) };
    }
    if ((field !== "width" && field !== "height") || sized) return undefined;
    sized = true;
    return { key: `${node.id}:size`, name, lead: "size on the canvas becomes", value: `${node.width} by ${node.height}` };
  });
}

function edgeValues(graph: Graph, proposed: Graph, was: GraphEdge, edge: GraphEdge): ValueLine[] {
  const changes = changesTo(was, edge);
  if (!changes) return [];
  const name = oneLine(connectionName(graph, edge.id));
  let ended = false;
  return valuesOf(edge.id, name, changes, (field) => {
    if (FIELDS[field] !== "ends" || ended) return undefined;
    ended = true;
    const [from, to] = [edge.sourceId, edge.targetId].map((end) => named(proposed.nodes.get(end)));
    return { key: `${edge.id}:ends`, name, lead: "ends become", value: `${from} to ${to}` };
  });
}

/** By the layer each is counted in. */
function valuesIn(graph: Graph, proposed: Graph): Map<LayerId, ValueLine[]> {
  const layers = new Map<LayerId, ValueLine[]>();
  const put = (layer: LayerId, lines: ValueLine[]) => {
    if (lines.length === 0) return;
    const there = layers.get(layer);
    if (there) there.push(...lines);
    else layers.set(layer, lines);
  };
  for (const node of proposed.nodes.values()) {
    const was = graph.nodes.get(node.id);
    if (was) put(node.parentId, nodeValues(graph, proposed, was, node));
  }
  for (const edge of proposed.edges.values()) {
    const was = graph.edges.get(edge.id);
    if (was) put(proposed.nodes.get(edge.sourceId)!.parentId, edgeValues(graph, proposed, was, edge));
  }
  return layers;
}

function ofTheModel(graph: Graph, proposed: Graph): ValueLine[] {
  return MODEL_FIELDS.filter((field) => proposed[field] !== graph[field]).map((field) =>
    becomes(`model:${field}`, "The model", field, proposed[field]),
  );
}

/** @param total Whether to say all that would go even where one line has it. */
export function summaryOf(graph: Graph, proposed: Graph, total = false): Summary {
  const summary = proposalSummary(graph, proposed);
  const touched = touchedIn(graph, proposed);
  const values = valuesIn(graph, proposed);
  // The top first, and then by name, so that the lines keep their places while the proposal is added to.
  const layers = summary
    .map((each) => ({ each, path: pathThrough(graph, proposed, each.layer).map(nameOf).join("\n") }))
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(({ each }) => ({
      layer: each.layer,
      text: `${each.layer === null ? "At the top" : `In ${wayOf(graph, proposed, each.layer)}`}: ${whatIsDone(each)}`,
      ids: [...(touched.get(each.layer) ?? [])],
      values: values.get(each.layer) ?? [],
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
    const name = kind === "node" ? named(graph.nodes.get(id)) : oneLine(connectionName(graph, id));
    if (!removed) return { kind, id, text: `${name}: ${listed([...words])}` };
    const what = kind === "node" ? "it or something in it" : "it";
    return { kind, id, text: `${name}, which would be removed: ${what} has changed` };
  });
}
