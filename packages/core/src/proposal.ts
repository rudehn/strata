// Changes that wait to be accepted: operations, with what they were made against.
import { z } from "zod";
import { applyBatch } from "./apply.ts";
import type { OperationError } from "./apply.ts";
import { changesTo, diffGraphs } from "./diff.ts";
import { fingerprint } from "./fingerprint.ts";
import { GraphIndex } from "./impact.ts";
import type { LayerId } from "./layers.ts";
import { sameValue } from "./sameValue.ts";
import { operationSchema } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode, Operation } from "./schema.ts";

export interface Proposal {
  operations: Operation[];
  /** What it was made against: each field it sets and each thing it removes, as it was. */
  baseline: { fields: Record<string, unknown>; removed: Record<string, string> };
}

export const PROPOSAL_LIMIT = 500;

export const proposalSchema: z.ZodType<Proposal> = z.strictObject({
  operations: z.array(operationSchema).min(1).max(PROPOSAL_LIMIT),
  baseline: z.strictObject({
    fields: z.record(z.string(), z.unknown()),
    removed: z.record(z.string(), z.string()),
  }),
});

type Kind = "node" | "edge" | "model";

// The baseline's keys: `kind:id:field` for a field and `kind:id` for what is removed. The model has an empty id.
const fieldKey = (kind: Kind, id: string, field: string) => `${kind}:${id}:${field}`;
const thingKey = (kind: Kind, id: string) => `${kind}:${id}`;

/** A key taken apart. The field can have colons of its own. */
function parts(key: string): { kind: Kind; id: string; field: string } {
  const [kind, id, ...field] = key.split(":");
  return { kind: kind as Kind, id: id!, field: field.join(":") };
}

const recordIn = (graph: Graph, kind: "node" | "edge", id: string): GraphNode | GraphEdge | undefined =>
  kind === "node" ? graph.nodes.get(id) : graph.edges.get(id);

const PROPERTY = "properties.";

/** What a field holds, with null for an absent property, or undefined if its node or connection is gone. */
function valueIn(graph: Graph, kind: Kind, id: string, field: string): unknown {
  if (kind === "model") return graph[field as "name" | "description"];
  const record = recordIn(graph, kind, id);
  if (!record) return undefined;
  if (!field.startsWith(PROPERTY)) return record[field as keyof typeof record];
  const key = field.slice(PROPERTY.length);
  return Object.hasOwn(record.properties, key) ? record.properties[key] : null;
}

/** An index of the graph, built only if something asks for one. */
function lazyIndex(graph: Graph): () => GraphIndex {
  let index: GraphIndex | undefined;
  return () => (index ??= new GraphIndex(graph));
}

interface FieldSet {
  kind: Kind;
  id: string;
  field: string;
}

function fieldsSet(operations: Operation[]): FieldSet[] {
  return operations.flatMap((operation): FieldSet[] => {
    if (operation.op === "updateModel") {
      return Object.keys(operation.set).map((field) => ({ kind: "model", id: "", field }));
    }
    if (operation.op !== "updateNode" && operation.op !== "updateEdge") return [];
    const kind = operation.op === "updateNode" ? "node" : "edge";
    const fields = [
      ...Object.keys(operation.set ?? {}),
      ...Object.keys(operation.properties ?? {}).map((key) => PROPERTY + key),
    ];
    return fields.map((field) => ({ kind, id: operation.id, field }));
  });
}

/**
 * The fingerprint of a thing and of all that would go with it from this graph: what is in and on a node, without
 * what the operations move away first.
 */
function marker(graph: Graph, operations: Operation[], indexed: () => GraphIndex) {
  const moved = new Set<string>();
  for (const operation of operations) {
    if (operation.op === "updateNode" && operation.set?.parentId !== undefined) moved.add(operation.id);
    if (operation.op === "updateEdge" && (operation.set?.sourceId ?? operation.set?.targetId) !== undefined) {
      moved.add(operation.id);
    }
  }
  return (kind: Kind, id: string): string => {
    if (kind === "edge") return fingerprint([graph.edges.get(id)!]);
    const { nodes, edges } = indexed().removalOf([id], moved);
    return fingerprint([
      ...[...nodes].map((each) => graph.nodes.get(each)!),
      ...[...edges].filter((each) => !moved.has(each)).map((each) => graph.edges.get(each)!),
    ]);
  };
}

/**
 * The baseline of operations that make `after` of `graph`. What the earlier proposal already set or removed keeps
 * what it was then, also a removal that another one has since taken in.
 */
function baselineOf(
  graph: Graph,
  after: Graph,
  operations: Operation[],
  proposal: Proposal | null,
): Proposal["baseline"] {
  const earlier = proposal?.baseline;
  const fields = fieldsSet(operations).map(({ kind, id, field }) => {
    const key = fieldKey(kind, id, field);
    const kept = earlier && Object.hasOwn(earlier.fields, key);
    return [key, kept ? earlier.fields[key] : valueIn(graph, kind, id, field)] as const;
  });

  const removed = new Set(
    operations.flatMap((operation) => {
      if (operation.op === "removeNode") return [thingKey("node", operation.id)];
      return operation.op === "removeEdge" ? [thingKey("edge", operation.id)] : [];
    }),
  );
  for (const key of Object.keys(earlier?.removed ?? {})) {
    const { kind, id } = parts(key);
    if (kind !== "model" && recordIn(graph, kind, id) && !recordIn(after, kind, id)) removed.add(key);
  }
  const indexed = lazyIndex(graph);
  const mark = marker(graph, operations, indexed);
  const markedBefore = marker(graph, proposal?.operations ?? [], indexed);
  // What goes with a removal can differ now that there are other operations. So its mark is made anew, unless what
  // it was made of has changed since, which it then keeps on saying.
  const markOf = (key: string) => {
    const { kind, id } = parts(key);
    const then = earlier?.removed[key];
    return then !== undefined && markedBefore(kind, id) !== then ? then : mark(kind, id);
  };
  return {
    fields: Object.fromEntries(fields),
    removed: Object.fromEntries([...removed].map((key) => [key, markOf(key)])),
  };
}

/**
 * Adds operations to a proposal, or starts one. What it already set keeps the baseline it had. null when nothing is
 * left of it. A proposal that is broken for this graph gives the error of its own operation, so ask standingOf first.
 */
export function extendProposal(
  graph: Graph,
  proposal: Proposal | null,
  operations: Operation[],
): { ok: true; proposal: Proposal | null; graph: Graph } | { ok: false; error: OperationError | { code: "too-many" } } {
  const made = proposal?.operations ?? [];
  // As one batch, which copies the model once. An error then names an operation by its place among the new ones.
  const result = applyBatch(graph, [...made, ...operations]);
  if (!result.ok) {
    const index = result.error.index - made.length;
    if (index < 0) return result;
    const message = result.error.message.replace(/^Operation \d+/, `Operation ${index}`);
    return { ok: false, error: { ...result.error, index, message } };
  }
  const all = diffGraphs(graph, result.graph);
  if (all.length > PROPOSAL_LIMIT) return { ok: false, error: { code: "too-many" } };
  const extended =
    all.length === 0 ? null : { operations: all, baseline: baselineOf(graph, result.graph, all, proposal) };
  return { ok: true, proposal: extended, graph: result.graph };
}

export type Standing =
  | { state: "fits"; graph: Graph }
  | { state: "changed"; graph: Graph; changes: { kind: Kind; id: string; name: string; field?: string }[] }
  | { state: "broken"; reason: string };

/** Why a proposal no longer fits, for people. */
function whyBroken(graph: Graph, operations: Operation[], { index, code }: OperationError): string {
  if (code === "parent-loop") return "A node it moves would end up inside itself.";
  if (code === "duplicate-id") return "What it adds is already there.";
  if (code === "too-many-properties") return "Something it changes has no room for more properties.";
  const operation = operations[index]!;
  switch (operation.op) {
    case "addNode":
      return "A node it adds to has been deleted.";
    case "addEdge":
      return "A node it connects has been deleted.";
    case "updateNode":
      return graph.nodes.has(operation.id)
        ? "A node it moves something into has been deleted."
        : "Something it changes has been deleted.";
    case "updateEdge":
      return graph.edges.has(operation.id)
        ? "A node it connects has been deleted."
        : "Something it changes has been deleted.";
    default:
      return "Something it removes has already been deleted.";
  }
}

/** How a proposal stands to a graph that may have changed since it was made. */
export function standingOf(graph: Graph, { operations, baseline }: Proposal): Standing {
  const result = applyBatch(graph, operations);
  if (!result.ok) return { state: "broken", reason: whyBroken(graph, operations, result.error) };

  const nameOf = (kind: Kind, id: string) => (kind === "model" ? graph.name : recordIn(graph, kind, id)!.name);
  const changes: Extract<Standing, { state: "changed" }>["changes"] = [];
  for (const [key, was] of Object.entries(baseline.fields)) {
    const { kind, id, field } = parts(key);
    if (!sameValue(valueIn(graph, kind, id, field), was)) changes.push({ kind, id, name: nameOf(kind, id), field });
  }
  const mark = marker(graph, operations, lazyIndex(graph));
  for (const [key, was] of Object.entries(baseline.removed)) {
    const { kind, id } = parts(key);
    // One that another removal took in may be gone already, which leaves nothing to take by surprise.
    if (kind === "model" || !recordIn(graph, kind, id)) continue;
    if (mark(kind, id) !== was) changes.push({ kind, id, name: nameOf(kind, id) });
  }
  return changes.length === 0
    ? { state: "fits", graph: result.graph }
    : { state: "changed", graph: result.graph, changes };
}

export interface Counts {
  added: number;
  changed: number;
  moved: number;
  removed: number;
}

export interface LayerSummary {
  layer: LayerId;
  nodes: Counts;
  edges: Counts;
}

const PLACE: readonly string[] = ["parentId", "x", "y"];

const none = (): Counts => ({ added: 0, changed: 0, moved: 0, removed: 0 });

/**
 * Per layer, what the proposal adds, changes, moves and removes, everything inside removed nodes counted, each in
 * the layer it was in. A connection is counted in the layer of its source. The model's own name and description are
 * in no layer.
 */
export function proposalSummary(before: Graph, after: Graph): LayerSummary[] {
  const layers = new Map<LayerId, LayerSummary>();
  const inLayer = (layer: LayerId) => {
    let summary = layers.get(layer);
    if (!summary) layers.set(layer, (summary = { layer, nodes: none(), edges: none() }));
    return summary;
  };

  for (const node of after.nodes.values()) {
    const was = before.nodes.get(node.id);
    if (!was) {
      inLayer(node.parentId).nodes.added += 1;
      continue;
    }
    const changes = changesTo(was, node);
    if (!changes) continue;
    const fields = Object.keys(changes.set ?? {});
    const { nodes } = inLayer(node.parentId);
    if (fields.some((field) => PLACE.includes(field))) nodes.moved += 1;
    if (changes.properties || fields.some((field) => !PLACE.includes(field))) nodes.changed += 1;
  }
  for (const node of before.nodes.values()) {
    if (!after.nodes.has(node.id)) inLayer(node.parentId).nodes.removed += 1;
  }

  const layerOf = (graph: Graph, edge: GraphEdge) => inLayer(graph.nodes.get(edge.sourceId)!.parentId).edges;
  for (const edge of after.edges.values()) {
    const was = before.edges.get(edge.id);
    if (!was) layerOf(after, edge).added += 1;
    else if (changesTo(was, edge)) layerOf(after, edge).changed += 1;
  }
  for (const edge of before.edges.values()) {
    if (!after.edges.has(edge.id)) layerOf(before, edge).removed += 1;
  }
  return [...layers.values()];
}
