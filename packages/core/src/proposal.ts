// Changes that wait to be accepted: operations, with what they were made against.
import { z } from "zod";
import { applyBatch } from "./apply.ts";
import type { OperationError } from "./apply.ts";
import { changesTo, diffGraphs } from "./diff.ts";
import { fingerprint } from "./fingerprint.ts";
import type { Marks } from "./fingerprint.ts";
import type { LayerId } from "./layers.ts";
import { sameValue } from "./sameValue.ts";
import { LIMITS, operationSchema } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode, Operation } from "./schema.ts";

export interface Proposal {
  operations: Operation[];
  /** What it was made against: each field it sets and each thing it removes, as it was. */
  baseline: { fields: Record<string, unknown>; removed: Record<string, string> };
}

export const PROPOSAL_LIMIT = 500;
/** How many entries a baseline can have, which also counts what earlier operations set or removed. */
export const BASELINE_LIMITS = { fields: 50_000, removed: 1000 };

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PROPERTY_FIELD = `properties\\..{1,${LIMITS.propertyKey}}`;
const FIELD_KEY = new RegExp(
  `^(?:node:${ID}:(?:parentId|type|name|description|x|y|width|height|${PROPERTY_FIELD})` +
    `|edge:${ID}:(?:sourceId|targetId|type|name|${PROPERTY_FIELD})` +
    "|model::(?:name|description))$",
  // A property's name can hold a line break.
  "s",
);
const REMOVED_KEY = new RegExp(`^(?:node|edge):${ID}$`);

/** A record of at most so many entries, each with a key of this form. */
const entries = <T extends z.ZodType>(key: RegExp, value: T, limit: number) =>
  z
    .record(z.string().regex(key), value)
    .refine((record) => Object.keys(record).length <= limit, `Use at most ${limit} entries.`);

// A browser sends it back, so it is checked: with an entry missing, a change made since would go unnoticed.
export const proposalSchema: z.ZodType<Proposal> = z
  .strictObject({
    operations: z.array(operationSchema).min(1).max(PROPOSAL_LIMIT),
    baseline: z.strictObject({
      fields: entries(FIELD_KEY, z.unknown(), BASELINE_LIMITS.fields),
      removed: entries(REMOVED_KEY, z.string(), BASELINE_LIMITS.removed),
    }),
  })
  .refine(
    ({ operations, baseline }) =>
      fieldsSet(operations).every(({ kind, id, field }) =>
        Object.hasOwn(baseline.fields, fieldKey(kind, id, field)),
      ) && removalsBy(operations).every((key) => Object.hasOwn(baseline.removed, key)),
    "The baseline lacks something that the operations set or remove.",
  );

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

/** The baseline keys of what the operations remove. */
function removalsBy(operations: Operation[]): string[] {
  return operations.flatMap((operation) => {
    if (operation.op === "removeNode") return [thingKey("node", operation.id)];
    return operation.op === "removeEdge" ? [thingKey("edge", operation.id)] : [];
  });
}

/**
 * The operations without the removals of nodes that another removal takes in. There are such once someone has moved
 * one node that a proposal removes into another, and removing it then is no longer possible, or needed.
 */
function withoutTakenIn(graph: Graph, operations: Operation[]): Operation[] {
  const removed = new Set<string>();
  // Where the operations put the nodes that they add or move.
  const put = new Map<string, string | null>();
  for (const operation of operations) {
    if (operation.op === "removeNode") removed.add(operation.id);
    else if (operation.op === "addNode") put.set(operation.node.id, operation.node.parentId);
    else if (operation.op === "updateNode" && operation.set?.parentId !== undefined) {
      put.set(operation.id, operation.set.parentId);
    }
  }
  const parentOf = (id: string) => (put.has(id) ? put.get(id)! : (graph.nodes.get(id)?.parentId ?? null));
  const takenIn = (id: string) => {
    // Operations that would make a loop are refused later, so the climb only has to end.
    const seen = new Set<string>();
    for (let above = parentOf(id); above !== null && !seen.has(above); above = parentOf(above)) {
      if (removed.has(above)) return true;
      seen.add(above);
    }
    return false;
  };
  return operations.filter(
    (operation) => operation.op !== "removeNode" || !graph.nodes.has(operation.id) || !takenIn(operation.id),
  );
}

/** The nodes directly inside each node. */
function contentsOf(graph: Graph): Map<string, string[]> {
  const contents = new Map<string, string[]>();
  for (const { id, parentId } of graph.nodes.values()) {
    if (parentId === null) continue;
    const inside = contents.get(parentId);
    if (inside) inside.push(id);
    else contents.set(parentId, [id]);
  }
  return contents;
}

/**
 * The fingerprint of each of these things and of all that would go with it from this graph: what is in and on a
 * node, without what the operations move away first. All are made in one walk, as there may be very many.
 */
function marksOf(graph: Graph, operations: Operation[], keys: readonly string[], marks: Marks): Map<string, string> {
  const moved = new Set<string>();
  const newEnds = new Map<string, { sourceId?: string; targetId?: string }>();
  for (const operation of operations) {
    if (operation.op === "updateNode" && operation.set?.parentId !== undefined) moved.add(operation.id);
    if (operation.op === "updateEdge" && operation.set) newEnds.set(operation.id, operation.set);
  }

  const goingWith = new Map<string, (GraphNode | GraphEdge)[]>();
  // For each node that goes, the removals it goes with: more than one where one has taken in another.
  const removalsOf = new Map<string, string[]>();
  let contents: Map<string, string[]> | undefined;
  for (const key of keys) {
    const { kind, id } = parts(key);
    if (kind !== "node") {
      goingWith.set(key, [graph.edges.get(id)!]);
      continue;
    }
    contents ??= contentsOf(graph);
    const nodes: GraphNode[] = [];
    goingWith.set(key, nodes);
    const inside = [id];
    for (let at = 0; at < inside.length; at++) {
      const each = inside[at]!;
      nodes.push(graph.nodes.get(each)!);
      const found = removalsOf.get(each);
      if (found) found.push(key);
      else removalsOf.set(each, [key]);
      for (const child of contents.get(each) ?? []) if (!moved.has(child)) inside.push(child);
    }
  }

  // A connection goes if one of its ends is still on what goes once the operations have moved what they move.
  if (removalsOf.size > 0) {
    for (const edge of graph.edges.values()) {
      const { sourceId = edge.sourceId, targetId = edge.targetId } = newEnds.get(edge.id) ?? {};
      const source = removalsOf.get(sourceId);
      const target = removalsOf.get(targetId);
      for (const key of source ?? []) goingWith.get(key)!.push(edge);
      for (const key of target ?? []) if (!source?.includes(key)) goingWith.get(key)!.push(edge);
    }
  }
  return new Map([...goingWith].map(([key, records]) => [key, fingerprint(records, marks)]));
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
  const fields = new Set(fieldsSet(operations).map(({ kind, id, field }) => fieldKey(kind, id, field)));
  const removed = new Set(removalsBy(operations));
  // What was set or removed earlier in a thing that now goes is still to be judged by.
  const goes = (key: string) => {
    const { kind, id } = parts(key);
    return kind !== "model" && recordIn(graph, kind, id) !== undefined && !recordIn(after, kind, id);
  };
  for (const key of Object.keys(earlier?.fields ?? {})) if (goes(key)) fields.add(key);
  for (const key of Object.keys(earlier?.removed ?? {})) if (goes(key)) removed.add(key);
  const fieldWas = (key: string) => {
    if (earlier && Object.hasOwn(earlier.fields, key)) return earlier.fields[key];
    const { kind, id, field } = parts(key);
    return valueIn(graph, kind, id, field);
  };
  const marks: Marks = new Map();
  const mark = marksOf(graph, operations, [...removed], marks);
  // Only one whose new mark is another needs the old operations asked about.
  const kept = [...removed].filter(
    (key) => earlier && Object.hasOwn(earlier.removed, key) && mark.get(key) !== earlier.removed[key],
  );
  const markedBefore = marksOf(graph, proposal?.operations ?? [], kept, marks);
  // What goes with a removal can differ now that there are other operations. So its mark is made anew, unless what
  // it was made of has changed since, which it then keeps on saying.
  const markOf = (key: string) => {
    const before = markedBefore.get(key);
    return before !== undefined && before !== earlier!.removed[key] ? earlier!.removed[key]! : mark.get(key)!;
  };
  return {
    fields: Object.fromEntries([...fields].map((key) => [key, fieldWas(key)])),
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
  const made = withoutTakenIn(graph, proposal?.operations ?? []);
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
  if (all.length === 0) return { ok: true, proposal: null, graph: result.graph };
  const baseline = baselineOf(graph, result.graph, all, proposal);
  const tooLarge = (["fields", "removed"] as const).some(
    (each) => Object.keys(baseline[each]).length > BASELINE_LIMITS[each],
  );
  if (tooLarge) return { ok: false, error: { code: "too-many" } };
  return { ok: true, proposal: { operations: all, baseline }, graph: result.graph };
}

/**
 * How a proposal stands. `graph` is what accepting it gives. To accept, apply diffGraphs from the current graph to
 * it: the proposal's own operations may no longer all apply as they are.
 */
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
  const needed = withoutTakenIn(graph, operations);
  const result = applyBatch(graph, needed);
  if (!result.ok) return { state: "broken", reason: whyBroken(graph, needed, result.error) };

  const nameOf = (kind: Kind, id: string) => (kind === "model" ? graph.name : recordIn(graph, kind, id)!.name);
  const changes: Extract<Standing, { state: "changed" }>["changes"] = [];
  // One that a removal took in may be gone already, which leaves nothing to take by surprise.
  const gone = (kind: Kind, id: string) => kind !== "model" && !recordIn(graph, kind, id);
  for (const [key, was] of Object.entries(baseline.fields)) {
    const { kind, id, field } = parts(key);
    if (gone(kind, id)) continue;
    if (!sameValue(valueIn(graph, kind, id, field), was)) changes.push({ kind, id, name: nameOf(kind, id), field });
  }
  const removed = Object.keys(baseline.removed).filter((key) => {
    const { kind, id } = parts(key);
    return kind !== "model" && !gone(kind, id);
  });
  const mark = marksOf(graph, operations, removed, new Map());
  for (const key of removed) {
    const { kind, id } = parts(key);
    if (mark.get(key) !== baseline.removed[key]) changes.push({ kind, id, name: nameOf(kind, id) });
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
