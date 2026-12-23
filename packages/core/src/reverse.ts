import type { Effect } from "./apply.ts";
import { LIMITS } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode, Operation, PropertyPatch } from "./schema.ts";
import { sameValue } from "./sameValue.ts";

export interface Conflict {
  entity: "node" | "edge" | "model";
  id: string;
  // "changed" also covers a move that would now make a loop, and properties that would now exceed the limit.
  reason: "changed" | "has-contents" | "has-edges" | "missing";
}

// A node, an edge or the model as one flat list of fields, with `properties.${key}` for each property.
// A field that is not listed reads as null, which is how effects record an absent property.
type Fields = Map<string, unknown>;

const PROPERTY = "properties.";

function fieldsOf(record: object): Fields {
  const fields: Fields = new Map();
  for (const [name, value] of Object.entries(record)) {
    if (name === "id") continue;
    if (name !== "properties") fields.set(name, value);
    else for (const [key, property] of Object.entries(value as object)) fields.set(PROPERTY + key, property);
  }
  return fields;
}

/** The reverse of fieldsOf, for some or all of the fields. A null property stays, to remove it in a patch. */
function recordOf(fields: Fields): { set: Record<string, unknown>; properties: PropertyPatch } {
  const set: [string, unknown][] = [];
  const properties: [string, unknown][] = [];
  for (const [name, value] of fields) {
    if (name.startsWith(PROPERTY)) properties.push([name.slice(PROPERTY.length), value]);
    else set.push([name, value]);
  }
  // fromEntries defines every key as its own, so no key can reach a prototype.
  return { set: Object.fromEntries(set), properties: Object.fromEntries(properties) as PropertyPatch };
}

const valueOf = (fields: Fields, name: string): unknown => fields.get(name) ?? null;

const namesIn = (a: Fields, b: Fields): Set<string> => new Set([...a.keys(), ...b.keys()]);

const sameFields = (a: Fields, b: Fields): boolean =>
  [...namesIn(a, b)].every((name) => sameValue(valueOf(a, name), valueOf(b, name)));

/** What one change did to one thing, from just before it to just after it. */
interface History {
  entity: Conflict["entity"];
  id: string;
  existed: boolean;
  exists: boolean;
  before: Fields;
  after: Fields;
  // Whether `before` lists everything, so that any field it lacks was absent.
  complete: boolean;
}

function historiesOf(effects: Effect[]): History[] {
  const histories = new Map<string, History>();
  for (const effect of effects) {
    const key = `${effect.entity}:${effect.id}`;
    let history = histories.get(key);
    if (!history) {
      const existed = "field" in effect || effect.before !== null;
      const { entity, id } = effect;
      history = { entity, id, existed, exists: existed, before: new Map(), after: new Map(), complete: !existed };
      histories.set(key, history);
    }
    if ("field" in effect) {
      if (!history.complete && !history.before.has(effect.field)) history.before.set(effect.field, effect.before);
      history.after.set(effect.field, effect.after);
    } else if (effect.after) {
      history.exists = true;
      history.after = fieldsOf(effect.after);
    } else if (effect.before) {
      // Fields already in `before` were changed earlier in the batch, and hold the older value.
      if (!history.complete) {
        for (const [name, value] of fieldsOf(effect.before)) {
          if (!history.before.has(name)) history.before.set(name, value);
        }
        history.complete = true;
      }
      history.exists = false;
      history.after = new Map();
    }
  }
  return [...histories.values()];
}

/** What a reversal would do to a graph, narrowed until applyBatch accepts all of it. */
class Reversal {
  readonly #graph: Graph;
  readonly #conflicts = new Map<string, Conflict>();
  readonly #restoredNodes = new Map<string, GraphNode>();
  readonly #restoredEdges = new Map<string, GraphEdge>();
  // Only the fields to put back.
  readonly #nodeEdits = new Map<string, Fields>();
  readonly #edgeEdits = new Map<string, Fields>();
  #modelEdit: Fields = new Map();
  readonly #removedNodes = new Set<string>();
  readonly #removedEdges = new Set<string>();

  constructor(graph: Graph, effects: Effect[]) {
    this.#graph = graph;
    for (const history of historiesOf(effects)) this.#consider(history);
    this.#requireParents();
    this.#refuseLoops();
    this.#requireEnds();
    this.#respectPropertyLimit(this.#nodeEdits, "node");
    this.#respectPropertyLimit(this.#edgeEdits, "edge");
    this.#keepOccupiedNodes();
  }

  get conflicts(): Conflict[] {
    return [...this.#conflicts.values()];
  }

  /** Edges leave before nodes, parents arrive before children, and nodes arrive before edges. */
  operations(): Operation[] {
    const byDepth = (ids: Iterable<string>) =>
      [...ids]
        .map((id) => ({ id, depth: this.#depth(id) }))
        .sort((a, b) => a.depth - b.depth)
        .map(({ id }) => id);
    const operations: Operation[] = [];
    if (this.#modelEdit.size > 0) operations.push({ op: "updateModel", set: recordOf(this.#modelEdit).set });
    for (const id of this.#removedEdges) operations.push({ op: "removeEdge", id });
    for (const id of byDepth(this.#restoredNodes.keys())) {
      operations.push({ op: "addNode", node: this.#restoredNodes.get(id) as GraphNode });
    }
    // Shallowest first: each node then moves under ancestors that are already in place, so no loop can form.
    for (const id of byDepth(this.#nodeEdits.keys())) {
      const fields = this.#nodeEdits.get(id) as Fields;
      if (fields.size > 0) operations.push({ op: "updateNode", id, ...recordOf(fields) });
    }
    for (const edge of this.#restoredEdges.values()) operations.push({ op: "addEdge", edge });
    for (const [id, fields] of this.#edgeEdits) {
      if (fields.size > 0) operations.push({ op: "updateEdge", id, ...recordOf(fields) });
    }
    // Deepest first, because removing a container would take its contents with it.
    for (const id of byDepth(this.#removedNodes).reverse()) operations.push({ op: "removeNode", id });
    return operations;
  }

  #conflict(entity: Conflict["entity"], id: string, reason: Conflict["reason"]): void {
    this.#conflicts.set(`${entity}:${id}:${reason}`, { entity, id, reason });
  }

  #current({ entity, id }: History): Fields | null {
    if (entity === "model") return fieldsOf({ name: this.#graph.name, description: this.#graph.description });
    const record = entity === "node" ? this.#graph.nodes.get(id) : this.#graph.edges.get(id);
    return record ? fieldsOf(record) : null;
  }

  /** Decides what to do about one thing by comparing what it holds now with what the change left. */
  #consider(history: History): void {
    const { entity, id, existed, exists, before, after } = history;
    const now = this.#current(history);
    if (!existed) {
      // Added by the change. If it has gone since, there is nothing left to take back.
      if (!exists || !now) return;
      if (!sameFields(now, after)) this.#conflict(entity, id, "changed");
      else if (entity === "node") this.#removedNodes.add(id);
      else this.#removedEdges.add(id);
    } else if (!exists) {
      if (now) {
        if (!sameFields(now, before)) this.#conflict(entity, id, "changed");
        return;
      }
      const { set, properties } = recordOf(before);
      // A property the change both added and removed reads as null, meaning it was never there.
      const present = Object.entries(properties).filter(([, value]) => value !== null);
      const record = { id, ...set, properties: Object.fromEntries(present) };
      if (entity === "node") this.#restoredNodes.set(id, record as GraphNode);
      else this.#restoredEdges.set(id, record as GraphEdge);
    } else {
      const edit: Fields = new Map();
      let parentChanged = false;
      // Whether the node is still in the container that the change put it in, and so is to be taken out of it.
      const takenBack =
        now !== null &&
        !sameValue(valueOf(before, "parentId"), valueOf(after, "parentId")) &&
        sameValue(valueOf(now, "parentId"), valueOf(after, "parentId"));
      for (const name of namesIn(before, after)) {
        const was = valueOf(before, name);
        const became = valueOf(after, name);
        // Put somewhere else in there since, it stays: where it was is for a place it has been taken from.
        if (takenBack && (name === "x" || name === "y") && !sameValue(valueOf(now, name), became)) {
          this.#conflict(entity, id, "changed");
          parentChanged = true;
          continue;
        }
        if (sameValue(was, became)) continue;
        if (!now) {
          this.#conflict(entity, id, "missing");
          return;
        }
        if (sameValue(valueOf(now, name), became)) edit.set(name, was);
        else if (!sameValue(valueOf(now, name), was)) {
          this.#conflict(entity, id, "changed");
          if (name === "parentId") parentChanged = true;
        }
      }
      if (parentChanged) this.#leaveInPlace(edit);
      if (entity === "model") this.#modelEdit = edit;
      else if (entity === "node") this.#nodeEdits.set(id, edit);
      else this.#edgeEdits.set(id, edit);
    }
  }

  // A position is relative to the parent, so it goes back only where the parent does.
  #leaveInPlace(edit: Fields): void {
    for (const field of ["parentId", "x", "y"]) edit.delete(field);
  }

  #willHaveNode(id: string): boolean {
    return this.#graph.nodes.has(id) || this.#restoredNodes.has(id);
  }

  /** The parent a node will have once the reversal is done. */
  #parentOf(id: string): string | null {
    const edit = this.#nodeEdits.get(id);
    if (edit?.has("parentId")) return edit.get("parentId") as string | null;
    return (this.#restoredNodes.get(id) ?? this.#graph.nodes.get(id))?.parentId ?? null;
  }

  #depth(id: string): number {
    let depth = 0;
    for (let parent = this.#parentOf(id); parent !== null; parent = this.#parentOf(parent)) depth += 1;
    return depth;
  }

  #requireParents(): void {
    let dropped = true;
    // Dropping one node can leave another without its parent.
    while (dropped) {
      dropped = false;
      for (const [id, node] of this.#restoredNodes) {
        if (node.parentId === null || this.#willHaveNode(node.parentId)) continue;
        this.#restoredNodes.delete(id);
        this.#conflict("node", id, "missing");
        dropped = true;
      }
    }
    for (const [id, edit] of this.#nodeEdits) {
      const parentId = edit.get("parentId") as string | null | undefined;
      if (!parentId || this.#willHaveNode(parentId)) continue;
      this.#leaveInPlace(edit);
      this.#conflict("node", id, "missing");
    }
  }

  // Something moved since can turn a move back into a loop.
  #refuseLoops(): void {
    let dropped = true;
    // Leaving one node where it is changes the chains the others were checked against.
    while (dropped) {
      dropped = false;
      for (const [id, edit] of this.#nodeEdits) {
        if (!edit.has("parentId") || !this.#isInsideItself(id)) continue;
        this.#leaveInPlace(edit);
        this.#conflict("node", id, "changed");
        dropped = true;
      }
    }
  }

  #isInsideItself(id: string): boolean {
    const seen = new Set<string>();
    for (let parent = this.#parentOf(id); parent !== null && !seen.has(parent); parent = this.#parentOf(parent)) {
      if (parent === id) return true;
      seen.add(parent);
    }
    return false;
  }

  #requireEnds(): void {
    for (const [id, edge] of this.#restoredEdges) {
      if (this.#willHaveNode(edge.sourceId) && this.#willHaveNode(edge.targetId)) continue;
      this.#restoredEdges.delete(id);
      this.#conflict("edge", id, "missing");
    }
    for (const [id, edit] of this.#edgeEdits) {
      for (const end of ["sourceId", "targetId"]) {
        const nodeId = edit.get(end) as string | undefined;
        if (nodeId === undefined || this.#willHaveNode(nodeId)) continue;
        edit.delete(end);
        this.#conflict("edge", id, "missing");
      }
    }
  }

  // Properties added since can leave no room for the ones to put back.
  #respectPropertyLimit(edits: Map<string, Fields>, entity: "node" | "edge"): void {
    for (const [id, edit] of edits) {
      const record = entity === "node" ? this.#graph.nodes.get(id) : this.#graph.edges.get(id);
      const restored = [...edit].filter(([name]) => name.startsWith(PROPERTY));
      if (!record || restored.length === 0) continue;
      const keys = new Set(Object.keys(record.properties));
      const count = keys.size;
      for (const [name, value] of restored) {
        if (value === null) keys.delete(name.slice(PROPERTY.length));
        else keys.add(name.slice(PROPERTY.length));
      }
      if (keys.size <= LIMITS.properties || keys.size <= count) continue;
      for (const [name] of restored) edit.delete(name);
      this.#conflict(entity, id, "changed");
    }
  }

  /** A node stays if anything would still be inside it or connected to it, and so then does its container. */
  #keepOccupiedNodes(): void {
    const kept = new Set<string>();
    const keep = (id: string | null, reason: "has-contents" | "has-edges"): void => {
      if (id === null || !this.#removedNodes.has(id)) return;
      this.#conflict("node", id, reason);
      if (kept.has(id)) return;
      kept.add(id);
      keep(this.#parentOf(id), "has-contents");
    };
    for (const id of [...this.#graph.nodes.keys(), ...this.#restoredNodes.keys()]) {
      if (!this.#removedNodes.has(id)) keep(this.#parentOf(id), "has-contents");
    }
    for (const [id, edge] of this.#graph.edges) {
      if (this.#removedEdges.has(id)) continue;
      const edit = this.#edgeEdits.get(id);
      keep((edit?.get("sourceId") as string | undefined) ?? edge.sourceId, "has-edges");
      keep((edit?.get("targetId") as string | undefined) ?? edge.targetId, "has-edges");
    }
    for (const id of kept) this.#removedNodes.delete(id);
  }
}

/**
 * Plans the operations that take a change back out of a graph, which may have been edited since.
 * A later edit is never overwritten: what would do so is left out and listed as a conflict.
 */
export function planReversal(graph: Graph, effects: Effect[]): { operations: Operation[]; conflicts: Conflict[] } {
  const reversal = new Reversal(graph, effects);
  return { operations: reversal.operations(), conflicts: reversal.conflicts };
}
