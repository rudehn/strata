// Changes that wait to be accepted: operations, with what they were made against.
import { z } from "zod";
import { applyBatch } from "./apply.ts";
import type { OperationError } from "./apply.ts";
import { changesTo, diffGraphs } from "./diff.ts";
import { nodeMark, recordMark } from "./fingerprint.ts";
import { listOf, recordOf } from "./firstWrong.ts";
import type { LayerId } from "./layers.ts";
import { sameValue } from "./sameValue.ts";
import { EDGE_FIELDS, LIMITS, MODEL_FIELDS, NODE_FIELDS, operationSchema, propertyValueSchema } from "./schema.ts";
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
const oneOf = (fields: readonly string[]) => fields.filter((field) => field !== "id").join("|");
const FIELD_KEY = new RegExp(
  `^(?:node:${ID}:(?:${oneOf(NODE_FIELDS)}|${PROPERTY_FIELD})` +
    `|edge:${ID}:(?:${oneOf(EDGE_FIELDS)}|${PROPERTY_FIELD})` +
    `|model::(?:${oneOf(MODEL_FIELDS)}))$`,
  // A property's name can hold a line break.
  "s",
);
const REMOVED_KEY = new RegExp(`^(?:node|edge):${ID}$`);

// What a field can hold: a text, a number, nothing, or a property's value. Not anything of any depth, which could not be
// sent back as JSON.
const heldSchema = z.union([z.string(), z.number(), z.null(), propertyValueSchema]);

const keyOf = (form: RegExp) => z.string().regex(form);

// A browser sends it back, so it is checked: with an entry missing, a change made since would go unnoticed.
export const proposalSchema: z.ZodType<Proposal> = z
  .strictObject({
    operations: listOf(operationSchema, PROPOSAL_LIMIT, 1),
    baseline: z.strictObject({
      fields: recordOf(keyOf(FIELD_KEY), heldSchema, BASELINE_LIMITS.fields),
      removed: recordOf(keyOf(REMOVED_KEY), z.string(), BASELINE_LIMITS.removed),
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
 * These nodes and all that is in them, but for what is moved away, each once and after everything in it. A loop
 * rather than recursion, because nothing limits how deep a model goes.
 */
function inOutOrder(roots: string[], contents: Map<string, string[]>, moved: ReadonlySet<string>): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  // A node is met twice: first to put what is in it on top of it, then, with that done, to list it.
  const stack: { id: string; done: boolean }[] = roots.map((id) => ({ id, done: false }));
  for (let next = stack.pop(); next; next = stack.pop()) {
    const { id, done } = next;
    if (done) order.push(id);
    if (done || seen.has(id)) continue;
    seen.add(id);
    stack.push({ id, done: true });
    for (const child of contents.get(id) ?? []) if (!moved.has(child)) stack.push({ id: child, done: false });
  }
  return order;
}

/**
 * The mark of each of these things and of all that would go with it from this graph: what is in and on a node,
 * without what the operations move away first. A node's mark is made from those of its contents, so each node is
 * gone through once, however many of the removals it is inside.
 */
function marksOf(graph: Graph, operations: Operation[], keys: readonly string[]): Map<string, string> {
  const moved = new Set<string>();
  const newEnds = new Map<string, { sourceId?: string; targetId?: string }>();
  for (const operation of operations) {
    if (operation.op === "updateNode" && operation.set?.parentId !== undefined) moved.add(operation.id);
    if (operation.op === "updateEdge" && operation.set) newEnds.set(operation.id, operation.set);
  }

  const found = new Map<string, string>();
  const asked: { key: string; id: string }[] = [];
  for (const key of keys) {
    const { kind, id } = parts(key);
    if (kind === "node") asked.push({ key, id });
    else found.set(key, recordMark(graph.edges.get(id)!));
  }
  if (asked.length === 0) return found;

  const contents = contentsOf(graph);
  const order = inOutOrder(
    asked.map(({ id }) => id),
    contents,
    moved,
  );
  // A connection goes if one of its ends is still on what goes once the operations have moved what they move.
  const connections = new Map(order.map((id) => [id, [] as string[]]));
  for (const edge of graph.edges.values()) {
    const ends = newEnds.get(edge.id);
    const [sourceId, targetId] = [ends?.sourceId ?? edge.sourceId, ends?.targetId ?? edge.targetId];
    const source = connections.get(sourceId);
    const target = sourceId === targetId ? undefined : connections.get(targetId);
    if (!source && !target) continue;
    const mark = recordMark(edge);
    source?.push(mark);
    target?.push(mark);
  }

  const ofNode = new Map<string, string>();
  for (const id of order) {
    const inside = (contents.get(id) ?? []).filter((child) => !moved.has(child)).map((child) => ofNode.get(child)!);
    ofNode.set(id, nodeMark(recordMark(graph.nodes.get(id)!), connections.get(id)!, inside));
  }
  for (const { key, id } of asked) found.set(key, ofNode.get(id)!);
  return found;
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
  const mark = marksOf(graph, operations, [...removed]);
  // Only one whose new mark is another needs the old operations asked about.
  const kept = [...removed].filter(
    (key) => earlier && Object.hasOwn(earlier.removed, key) && mark.get(key) !== earlier.removed[key],
  );
  const markedBefore = marksOf(graph, proposal?.operations ?? [], kept);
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
):
  | { ok: true; proposal: Proposal | null; graph: Graph }
  // Too many operations, or too much in the record of what they were made against.
  | { ok: false; error: OperationError | { code: "too-many"; of: "operations" | "record" } } {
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
  if (all.length > PROPOSAL_LIMIT) return { ok: false, error: { code: "too-many", of: "operations" } };
  if (all.length === 0) return { ok: true, proposal: null, graph: result.graph };
  const baseline = baselineOf(graph, result.graph, all, proposal);
  const tooLarge = (["fields", "removed"] as const).some(
    (each) => Object.keys(baseline[each]).length > BASELINE_LIMITS[each],
  );
  if (tooLarge) return { ok: false, error: { code: "too-many", of: "record" } };
  return { ok: true, proposal: { operations: all, baseline }, graph: result.graph };
}

/** How a proposal stands to a graph. Accepting applies `operations` to that graph, which gives `graph`. */
export type Standing =
  | { state: "fits"; graph: Graph; operations: Operation[] }
  | {
      state: "changed";
      graph: Graph;
      operations: Operation[];
      changes: { kind: Kind; id: string; name: string; field?: string }[];
    }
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
  const mark = marksOf(graph, operations, removed);
  for (const key of removed) {
    const { kind, id } = parts(key);
    if (mark.get(key) !== baseline.removed[key]) changes.push({ kind, id, name: nameOf(kind, id) });
  }
  const accepted = { graph: result.graph, operations: needed };
  return changes.length === 0 ? { state: "fits", ...accepted } : { state: "changed", ...accepted, changes };
}

/**
 * Whether accepting would overwrite and remove the same in `fresh` as in `shown`, so that what someone agreed to for
 * the one holds for the other.
 */
export function sameStakes(shown: Graph, fresh: Graph, { operations, baseline }: Proposal): boolean {
  const fields = Object.keys(baseline.fields).every((key) => {
    const { kind, id, field } = parts(key);
    return sameValue(valueIn(shown, kind, id, field), valueIn(fresh, kind, id, field));
  });
  const marks = (graph: Graph) => {
    const there = Object.keys(baseline.removed).filter((key) => {
      const { kind, id } = parts(key);
      return kind !== "model" && recordIn(graph, kind, id) !== undefined;
    });
    return marksOf(graph, operations, there);
  };
  const [before, now] = [marks(shown), marks(fresh)];
  return fields && before.size === now.size && [...before].every(([key, mark]) => now.get(key) === mark);
}

/** Whether what one operation would do is already so. */
function holds(graph: Graph, operation: Operation): boolean {
  // A record is as it would be added when every field and property of it is.
  const same = (record: GraphNode | GraphEdge | undefined, wanted: GraphNode | GraphEdge) =>
    record !== undefined && changesTo(record, wanted) === undefined;
  switch (operation.op) {
    case "addNode":
      return same(graph.nodes.get(operation.node.id), operation.node);
    case "addEdge":
      return same(graph.edges.get(operation.edge.id), operation.edge);
    case "removeNode":
      return !graph.nodes.has(operation.id);
    case "removeEdge":
      return !graph.edges.has(operation.id);
    default: {
      const set = fieldsSet([operation]);
      const wanted = (field: string): unknown => {
        if (field.startsWith(PROPERTY)) {
          return operation.op === "updateModel" ? null : operation.properties?.[field.slice(PROPERTY.length)];
        }
        return (operation.set as Record<string, unknown>)[field];
      };
      return set.every(({ kind, id, field }) => sameValue(valueIn(graph, kind, id, field), wanted(field)));
    }
  }
}

/**
 * Whether the graph already is as the proposal would have it, as after accepting it was cut short before that was
 * noted.
 */
export const isMade = (graph: Graph, { operations }: Proposal): boolean =>
  operations.every((operation) => holds(graph, operation));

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
