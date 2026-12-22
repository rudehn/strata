import { describe, expect, it } from "vitest";
import { addEdge, addNode, edge, id, node } from "./testFixtures.ts";
import { LIMITS, applyBatch, emptyGraph } from "./index.ts";
import type { Graph, Operation, Properties, PropertyValue } from "./index.ts";

function applied(graph: Graph, operations: Operation[]) {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

/** Everything in a graph, down to each property, to show that nothing changed it. */
const snapshot = (graph: Graph) => JSON.stringify([graph.name, graph.description, [...graph.nodes], [...graph.edges]]);

const build = (...operations: Operation[]) => applied(emptyGraph("Shop"), operations).graph;

describe("applyBatch", () => {
  it("adds two nodes and an edge between them in one batch", () => {
    const { graph, effects } = applied(emptyGraph("Shop"), [addNode(1), addNode(2), addEdge(3, 1, 2)]);

    expect([...graph.nodes.values()]).toEqual([node(1), node(2)]);
    expect([...graph.edges.values()]).toEqual([edge(3, 1, 2)]);
    expect(effects).toEqual([
      { entity: "node", id: id(1), before: null, after: node(1) },
      { entity: "node", id: id(2), before: null, after: node(2) },
      { entity: "edge", id: id(3), before: null, after: edge(3, 1, 2) },
    ]);
  });

  it("applies nothing when one operation fails, and leaves the input alone", () => {
    const graph = build(addNode(1));
    const before = snapshot(graph);

    const result = applyBatch(graph, [
      { op: "updateNode", id: id(1), set: { name: "Changed" }, properties: { a: { kind: "text", value: "b" } } },
      addNode(2),
      addEdge(3, 1, 9),
    ]);

    expect(result).toMatchObject({ ok: false, error: { index: 2, code: "not-found" } });
    expect(snapshot(graph)).toBe(before);
  });

  it("does not mutate the input or keep the caller's objects", () => {
    const graph = build(addNode(1), addNode(2), addEdge(3, 1, 2));
    const before = snapshot(graph);
    const value = (): PropertyValue => ({ kind: "text", value: "given" });
    const added = node(4, { properties: { a: value() } });
    const connected = edge(5, 4, 2, { properties: { a: value() } });
    const patched = { node: value(), edge: value() };

    const result = applied(graph, [
      { op: "updateModel", set: { name: "Store" } },
      { op: "addNode", node: added },
      { op: "addEdge", edge: connected },
      { op: "updateNode", id: id(2), properties: { b: patched.node } },
      { op: "updateEdge", id: id(3), properties: { b: patched.edge } },
      { op: "removeNode", id: id(1) },
    ]);
    const after = JSON.stringify([snapshot(result.graph), result.effects]);
    added.name = "Mutated";
    connected.name = "Mutated";
    for (const given of [added.properties["a"], connected.properties["a"], patched.node, patched.edge]) {
      if (given) given.value = "mutated";
    }

    expect(snapshot(graph)).toBe(before);
    expect(JSON.stringify([snapshot(result.graph), result.effects])).toBe(after);
  });

  it.each<[string, Operation, string, string]>([
    ["a node that exists", addNode(1), "duplicate-id", id(1)],
    ["an edge that exists", addEdge(3, 1, 2), "duplicate-id", id(3)],
    ["an update of a missing node", { op: "updateNode", id: id(9), set: {} }, "not-found", id(9)],
    ["a removal of a missing node", { op: "removeNode", id: id(9) }, "not-found", id(9)],
    ["an update of a missing edge", { op: "updateEdge", id: id(9), set: {} }, "not-found", id(9)],
    ["a removal of a missing edge", { op: "removeEdge", id: id(9) }, "not-found", id(9)],
    ["a node in a missing parent", addNode(4, { parentId: id(9) }), "not-found", id(9)],
    ["a move into a missing parent", { op: "updateNode", id: id(1), set: { parentId: id(9) } }, "not-found", id(9)],
    ["an edge from a missing node", addEdge(4, 9, 1), "not-found", id(9)],
    ["an edge moved to a missing node", { op: "updateEdge", id: id(3), set: { targetId: id(9) } }, "not-found", id(9)],
    ["a node inside itself", addNode(4, { parentId: id(4) }), "parent-loop", id(4)],
    ["a move into itself", { op: "updateNode", id: id(1), set: { parentId: id(1) } }, "parent-loop", id(1)],
    ["a move into its own child", { op: "updateNode", id: id(1), set: { parentId: id(2) } }, "parent-loop", id(1)],
  ])("refuses %s", (_, operation, code, namedId) => {
    const graph = build(addNode(1), addNode(2, { parentId: id(1) }), addEdge(3, 1, 2));

    const result = applyBatch(graph, [operation]);

    expect(result).toMatchObject({ ok: false, error: { index: 0, code } });
    if (result.ok) return;
    expect(result.error.message).toContain(operation.op);
    expect(result.error.message).toContain(namedId);
  });

  it.each<[string, Operation, boolean]>([
    ["a missing parent", addNode(4, { parentId: id(9) }), true],
    ["a missing source", addEdge(4, 9, 1), true],
    ["a missing target", { op: "updateEdge", id: id(3), set: { targetId: id(9) } }, true],
    ["an updated node", { op: "updateNode", id: id(9), set: {} }, false],
    ["a removed node", { op: "removeNode", id: id(9) }, false],
    ["an updated edge", { op: "updateEdge", id: id(9), set: {} }, false],
    ["a removed edge", { op: "removeEdge", id: id(9) }, false],
  ])("says to add %s first only where adding it helps", (_, operation, hinted) => {
    const graph = build(addNode(1), addNode(2), addEdge(3, 1, 2));

    const result = applyBatch(graph, [operation]);

    expect(!result.ok && result.error.message.includes("Add it first.")).toBe(hinted);
  });

  it("removes a node's contents at any depth and every edge touching them", () => {
    const graph = build(
      addNode(1),
      addNode(2, { parentId: id(1) }),
      addNode(3, { parentId: id(2) }),
      addNode(4),
      addEdge(5, 3, 4),
      addEdge(6, 4, 1),
      addEdge(7, 2, 3),
      addEdge(8, 4, 4),
    );

    const { graph: after, effects } = applied(graph, [{ op: "removeNode", id: id(1) }]);

    expect([...after.nodes.keys()]).toEqual([id(4)]);
    expect([...after.edges.keys()]).toEqual([id(8)]);
    expect(effects).toHaveLength(6);
    expect(new Set(effects.map((effect) => effect.id))).toEqual(new Set([1, 2, 3, 5, 6, 7].map(id)));
    expect(effects.every((effect) => !("field" in effect) && effect.after === null)).toBe(true);
    // Edges go first and contents before their container, so the effects replay in order.
    expect(effects.slice(3).map((effect) => effect.id)).toEqual([id(3), id(2), id(1)]);
  });

  it("removes what was added, moved or connected earlier in the same batch", () => {
    const graph = build(addNode(1), addNode(2), addNode(3, { parentId: id(2) }), addNode(4), addEdge(5, 4, 4));

    const { graph: after } = applied(graph, [
      { op: "removeNode", id: id(4) },
      addNode(6, { parentId: id(1) }),
      addNode(7),
      addEdge(8, 7, 2),
      addEdge(9, 2, 2),
      { op: "updateNode", id: id(3), set: { parentId: id(1) } },
      { op: "updateEdge", id: id(9), set: { sourceId: id(6), targetId: id(7) } },
      { op: "removeNode", id: id(1) },
    ]);

    expect([...after.nodes.keys()]).toEqual([id(2), id(7)]);
    expect([...after.edges.keys()]).toEqual([id(8)]);
  });

  it("forgets removed and moved things for later removals in the same batch", () => {
    const graph = build(addNode(1), addNode(2, { parentId: id(1) }), addNode(3), addNode(4), addEdge(5, 3, 4));

    const { graph: after, effects } = applied(graph, [
      { op: "removeNode", id: id(4) },
      { op: "updateNode", id: id(2), set: { parentId: null } },
      { op: "removeNode", id: id(1) },
      { op: "removeNode", id: id(3) },
    ]);

    expect([...after.nodes.keys()]).toEqual([id(2)]);
    expect(effects.filter((effect) => effect.id === id(5))).toHaveLength(1);
  });

  it("updates one property, leaving the others alone", () => {
    const properties: Properties = {
      engine: { kind: "text", value: "SQLite" },
      replicas: { kind: "number", value: 2 },
    };
    const graph = build(addNode(1, { properties }));

    const { graph: after, effects } = applied(graph, [
      { op: "updateNode", id: id(1), properties: { engine: { kind: "text", value: "Postgres" } } },
    ]);

    expect(after.nodes.get(id(1))?.properties).toEqual({
      engine: { kind: "text", value: "Postgres" },
      replicas: { kind: "number", value: 2 },
    });
    expect(effects).toEqual([
      {
        entity: "node",
        id: id(1),
        field: "properties.engine",
        before: { kind: "text", value: "SQLite" },
        after: { kind: "text", value: "Postgres" },
      },
    ]);
  });

  it("records an added or removed property against null", () => {
    const graph = build(addNode(1), addEdge(2, 1, 1));
    const value = { kind: "boolean", value: true } as const;

    const added = applied(graph, [{ op: "updateEdge", id: id(2), properties: { "a.b": value } }]);
    const removed = applied(added.graph, [{ op: "updateEdge", id: id(2), properties: { "a.b": null } }]);

    expect(added.effects).toEqual([
      { entity: "edge", id: id(2), field: "properties.a.b", before: null, after: value },
    ]);
    expect(removed.effects).toEqual([
      { entity: "edge", id: id(2), field: "properties.a.b", before: value, after: null },
    ]);
    expect(removed.graph.edges.get(id(2))?.properties).toEqual({});
  });

  it("yields one effect for each field of the model, a node and an edge", () => {
    const graph = build(addNode(1), addNode(2), addEdge(3, 1, 2));

    const { graph: after, effects } = applied(graph, [
      { op: "updateModel", set: { name: "Store", description: "Sells things" } },
      { op: "updateNode", id: id(1), set: { x: 8, y: null } },
      { op: "updateEdge", id: id(3), set: { name: "reads" } },
    ]);

    expect(after).toMatchObject({ name: "Store", description: "Sells things" });
    expect(effects).toEqual([
      { entity: "model", id: "", field: "name", before: "Shop", after: "Store" },
      { entity: "model", id: "", field: "description", before: "", after: "Sells things" },
      { entity: "node", id: id(1), field: "x", before: 0, after: 8 },
      { entity: "node", id: id(1), field: "y", before: 0, after: null },
      { entity: "edge", id: id(3), field: "name", before: "", after: "reads" },
    ]);
  });

  it("yields no effect when a field already holds the value", () => {
    const properties: Properties = { engine: { kind: "text", value: "Postgres" } };
    const graph = build(addNode(1, { properties }), addEdge(2, 1, 1));

    const { effects } = applied(graph, [
      { op: "updateModel", set: { name: "Shop", description: "" } },
      { op: "updateNode", id: id(1), set: { name: "Node 1", parentId: null }, properties },
      { op: "updateNode", id: id(1), properties: { missing: null } },
      { op: "updateEdge", id: id(2), set: { sourceId: id(1) } },
    ]);

    expect(effects).toEqual([]);
  });

  it("treats a change of property kind as a change", () => {
    const graph = build(addNode(1, { properties: { n: { kind: "text", value: "2026-01-01" } } }));

    const { effects } = applied(graph, [
      { op: "updateNode", id: id(1), properties: { n: { kind: "date", value: "2026-01-01" } } },
    ]);

    expect(effects).toHaveLength(1);
  });

  it("allows an edge to itself and two edges between the same nodes", () => {
    const graph = build(addNode(1), addNode(2), addEdge(3, 1, 1), addEdge(4, 1, 2), addEdge(5, 1, 2));
    expect(graph.edges.size).toBe(3);
  });

  it("treats inherited object keys as ordinary property names", () => {
    const graph = build(addNode(1));
    const value = { kind: "text", value: "x" } as const;

    const { effects } = applied(graph, [
      { op: "updateNode", id: id(1), properties: { toString: null } },
      { op: "updateNode", id: id(1), properties: { constructor: value } },
    ]);

    expect(effects).toEqual([
      { entity: "node", id: id(1), field: "properties.constructor", before: null, after: value },
    ]);
  });

  it("refuses a patch that takes a node over the property limit", () => {
    const properties: Properties = Object.fromEntries(
      Array.from({ length: LIMITS.properties }, (_, i) => [`p${i}`, { kind: "number", value: i }]),
    );
    const graph = build(addNode(1, { properties }));
    const value = { kind: "text", value: "x" } as const;

    expect(applyBatch(graph, [{ op: "updateNode", id: id(1), properties: { more: value } }])).toMatchObject({
      ok: false,
      error: { index: 0, code: "too-many-properties" },
    });
    expect(applyBatch(graph, [{ op: "updateNode", id: id(1), properties: { p0: null, more: value } }]).ok).toBe(true);
  });
});
