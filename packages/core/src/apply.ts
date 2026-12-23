import { GraphIndex } from "./impact.ts";
import { LIMITS } from "./schema.ts";
import type { Graph, GraphEdge, GraphNode, Operation, Properties, PropertyPatch } from "./schema.ts";
import { sameValue } from "./sameValue.ts";

export type Effect =
  // A node or edge that was added (before is null) or removed (after is null).
  | { entity: "node"; id: string; before: GraphNode | null; after: GraphNode | null }
  | { entity: "edge"; id: string; before: GraphEdge | null; after: GraphEdge | null }
  // One changed field: a plain name, or `properties.${key}` with null for an absent property.
  // The model has no id inside its own graph, so its effects carry an empty one.
  | { entity: "node" | "edge" | "model"; id: string; field: string; before: unknown; after: unknown };

/** Why core refuses an operation. */
export type ErrorCode = "duplicate-id" | "not-found" | "parent-loop" | "too-many-properties";

export interface OperationError {
  index: number;
  code: ErrorCode;
  message: string;
}

export type ApplyResult = { ok: true; graph: Graph; effects: Effect[] } | { ok: false; error: OperationError };

class Refusal extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const ADD_FIRST = " Add it first.";

const copyProperties = (properties: Properties): Properties =>
  Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, { ...value }]));

/** A private copy of a graph that records what each operation does to it. */
class Draft {
  name: string;
  description: string;
  readonly nodes: Map<string, GraphNode>;
  readonly edges: Map<string, GraphEdge>;
  readonly effects: Effect[] = [];
  // Built only once something is removed, because most batches never need it.
  #index: GraphIndex | null = null;

  constructor(graph: Graph) {
    this.name = graph.name;
    this.description = graph.description;
    this.nodes = new Map(graph.nodes);
    this.edges = new Map(graph.edges);
  }

  apply(operation: Operation): void {
    switch (operation.op) {
      case "updateModel": {
        const before = { name: this.name, description: this.description };
        const after = this.#assign("model", "", before, operation.set);
        this.name = after.name;
        this.description = after.description;
        return;
      }
      case "addNode": {
        const node = { ...operation.node, properties: copyProperties(operation.node.properties) };
        if (this.nodes.has(node.id)) throw new Refusal("duplicate-id", `node ${node.id} already exists.`);
        this.#checkParent(node.id, node.parentId);
        this.#putNode(node.id, node);
        this.effects.push({ entity: "node", id: node.id, before: null, after: node });
        return;
      }
      case "updateNode": {
        const before = this.#node(operation.id);
        const parentId = operation.set?.parentId;
        if (parentId !== undefined) this.#checkParent(before.id, parentId);
        const after = this.#update("node", before, operation.set, operation.properties);
        if (after.parentId !== before.parentId) this.#recordPlace(before, after);
        this.#putNode(before.id, after);
        return;
      }
      case "removeNode": {
        this.#remove(this.#node(operation.id).id);
        return;
      }
      case "addEdge": {
        const edge = { ...operation.edge, properties: copyProperties(operation.edge.properties) };
        if (this.edges.has(edge.id)) throw new Refusal("duplicate-id", `edge ${edge.id} already exists.`);
        this.#checkEnds(edge);
        this.#putEdge(edge.id, edge);
        this.effects.push({ entity: "edge", id: edge.id, before: null, after: edge });
        return;
      }
      case "updateEdge": {
        const before = this.#edge(operation.id);
        const after = this.#update("edge", before, operation.set, operation.properties);
        this.#checkEnds(after);
        this.#putEdge(before.id, after);
        return;
      }
      case "removeEdge": {
        this.#removeEdge(this.#edge(operation.id));
        return;
      }
    }
  }

  // The hint is for something the operation points at, where adding it would make the operation work.
  #node(id: string, hint = ""): GraphNode {
    const node = this.nodes.get(id);
    if (!node) throw new Refusal("not-found", `node ${id} does not exist.${hint}`);
    return node;
  }

  #edge(id: string): GraphEdge {
    const edge = this.edges.get(id);
    if (!edge) throw new Refusal("not-found", `edge ${id} does not exist.`);
    return edge;
  }

  #checkParent(id: string, parentId: string | null): void {
    for (let ancestor = parentId; ancestor !== null; ancestor = this.#node(ancestor, ADD_FIRST).parentId) {
      if (ancestor === id) {
        throw new Refusal("parent-loop", `node ${id} cannot be inside itself. Choose a parent outside it.`);
      }
    }
  }

  #checkEnds(edge: GraphEdge): void {
    this.#node(edge.sourceId, ADD_FIRST);
    this.#node(edge.targetId, ADD_FIRST);
  }

  #putNode(id: string, node: GraphNode | null): void {
    this.#index?.nodeChanged(this.nodes.get(id) ?? null, node);
    if (node) this.nodes.set(id, node);
    else this.nodes.delete(id);
  }

  #putEdge(id: string, edge: GraphEdge | null): void {
    this.#index?.edgeChanged(this.edges.get(id) ?? null, edge);
    if (edge) this.edges.set(id, edge);
    else this.edges.delete(id);
  }

  #removeEdge(edge: GraphEdge): void {
    this.#putEdge(edge.id, null);
    this.effects.push({ entity: "edge", id: edge.id, before: edge, after: null });
  }

  // Edges go first and contents before their container, so the effects can be replayed in order.
  #remove(nodeId: string): void {
    this.#index ??= new GraphIndex(this);
    const removal = this.#index.removalOf([nodeId]);
    for (const edgeId of removal.edges) this.#removeEdge(this.#edge(edgeId));
    for (const id of [...removal.nodes].reverse()) {
      const node = this.#node(id);
      this.#putNode(id, null);
      this.effects.push({ entity: "node", id, before: node, after: null });
    }
  }

  #update<T extends GraphNode | GraphEdge>(
    entity: "node" | "edge",
    before: T,
    set: Partial<NoInfer<T>> | undefined,
    patch: PropertyPatch | undefined,
  ): T {
    const after = this.#assign(entity, before.id, before, set ?? {});
    if (!patch) return after;
    return { ...after, properties: this.#patch(entity, before.id, before.properties, patch) };
  }

  // A position is relative to the parent, so a move to another one records it even where it stays the same: whoever
  // takes the move back can then tell whether the node has since been put elsewhere.
  #recordPlace(before: GraphNode, after: GraphNode): void {
    for (const field of ["x", "y"] as const) {
      if (after[field] !== before[field]) continue;
      this.effects.push({ entity: "node", id: before.id, field, before: before[field], after: after[field] });
    }
  }

  #assign<T extends object>(entity: "node" | "edge" | "model", id: string, before: T, set: Partial<T>): T {
    const after = { ...before };
    for (const field of Object.keys(set) as (keyof T & string)[]) {
      const value = set[field];
      if (value === undefined || value === before[field]) continue;
      after[field] = value;
      this.effects.push({ entity, id, field, before: before[field], after: value });
    }
    return after;
  }

  #patch(entity: "node" | "edge", id: string, properties: Properties, patch: PropertyPatch): Properties {
    // A map reads only the keys that were set, never inherited ones such as "constructor".
    const after = new Map(Object.entries(properties));
    for (const [key, value] of Object.entries(patch)) {
      const before = after.get(key) ?? null;
      if (sameValue(before, value)) continue;
      const copy = value && { ...value };
      if (copy) after.set(key, copy);
      else after.delete(key);
      this.effects.push({ entity, id, field: `properties.${key}`, before, after: copy });
    }
    if (after.size > LIMITS.properties && after.size > Object.keys(properties).length) {
      throw new Refusal("too-many-properties", `${entity} ${id} can hold ${LIMITS.properties} properties.`);
    }
    return Object.fromEntries(after);
  }
}

/** Applies every operation or none of them, leaving the given graph as it was. */
export function applyBatch(graph: Graph, operations: Operation[]): ApplyResult {
  const draft = new Draft(graph);
  for (const [index, operation] of operations.entries()) {
    try {
      draft.apply(operation);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const message = `Operation ${index} (${operation.op}): ${error.message}`;
      return { ok: false, error: { index, code: error.code, message } };
    }
  }
  const { name, description, nodes, edges, effects } = draft;
  return { ok: true, graph: { name, description, nodes, edges }, effects };
}
