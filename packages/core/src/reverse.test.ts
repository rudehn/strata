import { describe, expect, it } from "vitest";
import { addEdge, addNode, applied, edge, id, node } from "./testFixtures.ts";
import { LIMITS, emptyGraph, planReversal } from "./index.ts";
import type { Graph, Operation, Properties } from "./index.ts";

const build = (...operations: Operation[]) => applied(emptyGraph("Shop"), operations).graph;

/** Makes a change, lets others follow it, then reverses the change. */
function reversal(graph: Graph, change: Operation[], later: Operation[] = []) {
  const changed = applied(graph, change);
  const current = later.length > 0 ? applied(changed.graph, later).graph : changed.graph;
  const plan = planReversal(current, changed.effects);
  const result = applied(current, plan.operations);
  return { ...plan, current, graph: result.graph, effects: result.effects };
}

const text = (value: string) => ({ kind: "text", value }) as const;

const rename = (n: number, name: string): Operation => ({ op: "updateNode", id: id(n), set: { name } });
const move = (n: number, parent: number | null): Operation => ({
  op: "updateNode",
  id: id(n),
  set: { parentId: parent === null ? null : id(parent) },
});
const remove = (n: number): Operation => ({ op: "removeNode", id: id(n) });

describe("planReversal", () => {
  it("leaves a moved node where it is if it has since been put elsewhere in its new container", () => {
    const graph = build(addNode(1, { x: 0, y: 240 }), addNode(2));

    // Moved in with the position it had, then put somewhere else in there.
    const result = reversal(graph, [move(1, 2)], [{ op: "updateNode", id: id(1), set: { x: 400, y: 120 } }]);

    expect(result.conflicts).toEqual([{ entity: "node", id: id(1), reason: "changed" }]);
    expect(result.operations).toEqual([]);
  });

  it("reverses a move within one container whatever else has moved the node the other way", () => {
    const graph = build(addNode(1, { x: 0, y: 0 }));

    const result = reversal(
      graph,
      [{ op: "updateNode", id: id(1), set: { x: 8 } }],
      [{ op: "updateNode", id: id(1), set: { y: 16 } }],
    );

    expect(result.conflicts).toEqual([]);
    expect(result.graph.nodes.get(id(1))).toMatchObject({ x: 0, y: 16 });
  });

  it("restores a removed node with its contents, edges, ids and positions", () => {
    const graph = build(
      addNode(1, { x: 10, y: 20 }),
      addNode(2, { parentId: id(1), x: 30, y: 40 }),
      addNode(3, { parentId: id(2), properties: { engine: text("Postgres") } }),
      addNode(4),
      addEdge(5, 3, 4),
      addEdge(6, 4, 1),
      addEdge(7, 2, 2),
    );

    const result = reversal(graph, [remove(1)]);

    expect(result.conflicts).toEqual([]);
    expect(result.graph).toEqual(graph);
    expect(result.operations.map((operation) => operation.op)).toEqual([
      ...["addNode", "addNode", "addNode"],
      ...["addEdge", "addEdge", "addEdge"],
    ]);
  });

  it("removes edges before the nodes that were added with them", () => {
    const graph = build(addNode(1));

    const result = reversal(graph, [addNode(2), addNode(3, { parentId: id(2) }), addEdge(4, 1, 3), addEdge(5, 2, 2)]);

    expect(result.conflicts).toEqual([]);
    expect(result.graph).toEqual(graph);
    expect(result.operations.map((operation) => operation.op)).toEqual([
      ...["removeEdge", "removeEdge"],
      ...["removeNode", "removeNode"],
    ]);
  });

  it("leaves a field that was changed since, and restores the rest", () => {
    const graph = build(addNode(1), addEdge(2, 1, 1));

    const result = reversal(
      graph,
      [
        { op: "updateModel", set: { name: "Store", description: "Sells things" } },
        { op: "updateNode", id: id(1), set: { name: "Mine", x: 8 }, properties: { a: text("mine"), b: text("b") } },
        { op: "updateEdge", id: id(2), set: { name: "reads", type: "sync" } },
      ],
      [
        { op: "updateModel", set: { name: "Market" } },
        { op: "updateNode", id: id(1), set: { name: "Theirs" }, properties: { a: text("theirs") } },
        { op: "updateEdge", id: id(2), set: { name: "writes" } },
      ],
    );

    expect(result.conflicts).toEqual([
      { entity: "model", id: "", reason: "changed" },
      { entity: "node", id: id(1), reason: "changed" },
      { entity: "edge", id: id(2), reason: "changed" },
    ]);
    expect(result.graph).toMatchObject({ name: "Market", description: "" });
    expect(result.graph.nodes.get(id(1))).toEqual(node(1, { name: "Theirs", properties: { a: text("theirs") } }));
    expect(result.graph.edges.get(id(2))).toEqual(edge(2, 1, 1, { name: "writes" }));
  });

  it("sees no conflict where a later change already put the old value back", () => {
    const graph = build(addNode(1), addNode(2), addEdge(3, 1, 2));

    const result = reversal(
      graph,
      [rename(1, "Mine"), remove(2), addNode(4)],
      [rename(1, "Node 1"), addNode(2), addEdge(3, 1, 2), remove(4)],
    );

    expect(result).toMatchObject({ operations: [], conflicts: [] });
  });

  it("keeps an added node that has been edited since", () => {
    const result = reversal(build(), [addNode(1)], [rename(1, "Theirs")]);

    expect(result.operations).toEqual([]);
    expect(result.conflicts).toEqual([{ entity: "node", id: id(1), reason: "changed" }]);
  });

  it("keeps an added edge that has been edited since, and the nodes it joins", () => {
    const result = reversal(
      build(),
      [addNode(1), addNode(2), addEdge(3, 1, 2)],
      [{ op: "updateEdge", id: id(3), set: { name: "Theirs" } }],
    );

    expect(result.operations).toEqual([]);
    expect(result.conflicts).toEqual([
      { entity: "edge", id: id(3), reason: "changed" },
      { entity: "node", id: id(1), reason: "has-edges" },
      { entity: "node", id: id(2), reason: "has-edges" },
    ]);
  });

  it("keeps an added node that has since gained a child, and everything around it", () => {
    const result = reversal(build(), [addNode(1), addNode(2, { parentId: id(1) })], [addNode(3, { parentId: id(2) })]);

    expect(result.operations).toEqual([]);
    expect(result.conflicts).toEqual([
      { entity: "node", id: id(2), reason: "has-contents" },
      { entity: "node", id: id(1), reason: "has-contents" },
    ]);
  });

  it("keeps an added node that has since gained an edge", () => {
    const result = reversal(build(addNode(9)), [addNode(1), addNode(2)], [addEdge(3, 9, 1)]);

    expect(result.conflicts).toEqual([{ entity: "node", id: id(1), reason: "has-edges" }]);
    expect([...result.graph.nodes.keys()]).toEqual([id(9), id(1)]);
  });

  it("moves a node out of an added container and retargets an edge before removing it", () => {
    const graph = build(addNode(1), addNode(2), addEdge(3, 1, 1));

    const result = reversal(graph, [
      addNode(4),
      move(2, 4),
      { op: "updateEdge", id: id(3), set: { targetId: id(4) } },
    ]);

    expect(result.conflicts).toEqual([]);
    expect(result.graph).toEqual(graph);
  });

  it("moves containers back in an order that never makes a loop", () => {
    const graph = build(addNode(1), addNode(2, { parentId: id(1) }), addNode(3, { parentId: id(2) }));

    // Turns the chain 1 > 2 > 3 upside down.
    const result = reversal(graph, [move(3, null), move(2, 3), move(1, 2)]);

    expect(result.conflicts).toEqual([]);
    expect(result.graph).toEqual(graph);
  });

  it("leaves a node where it is if moving it back would make a loop", () => {
    const graph = build(addNode(1), addNode(2, { parentId: id(1) }));

    const result = reversal(graph, [move(2, null)], [move(1, 2)]);

    expect(result.operations).toEqual([]);
    expect(result.conflicts).toEqual([{ entity: "node", id: id(2), reason: "changed" }]);
  });

  // Positions are relative to the parent, so an old position means nothing under another one.
  describe("leaves a node's position alone when it cannot put back its parent", () => {
    const relocate = (n: number, parent: number | null, x: number, y: number): Operation => ({
      op: "updateNode",
      id: id(n),
      set: { parentId: parent === null ? null : id(parent), x, y },
    });

    it("because the node has moved again", () => {
      const graph = build(addNode(1), addNode(2), addNode(3), addNode(4, { parentId: id(1), x: 1, y: 2 }));

      const result = reversal(graph, [relocate(4, 2, 30, 40)], [move(4, 3)]);

      expect(result.conflicts).toEqual([{ entity: "node", id: id(4), reason: "changed" }]);
      expect(result.operations).toEqual([]);
    });

    it("because the old parent has gone", () => {
      const graph = build(addNode(1), addNode(2, { parentId: id(1), x: 1, y: 2 }));

      const result = reversal(graph, [relocate(2, null, 30, 40)], [remove(1)]);

      expect(result.conflicts).toEqual([{ entity: "node", id: id(2), reason: "missing" }]);
      expect(result.operations).toEqual([]);
    });

    it("because moving back would make a loop", () => {
      const graph = build(addNode(1), addNode(2, { parentId: id(1), x: 1, y: 2 }));

      const result = reversal(graph, [relocate(2, null, 30, 40)], [move(1, 2)]);

      expect(result.conflicts).toEqual([{ entity: "node", id: id(2), reason: "changed" }]);
      expect(result.operations).toEqual([]);
    });
  });

  it("reports missing for an edge or a node whose other end or parent no longer exists", () => {
    const graph = build(addNode(1), addNode(2), addNode(3, { parentId: id(2) }), addEdge(4, 1, 2), addEdge(5, 1, 1));

    const result = reversal(
      graph,
      [
        { op: "removeEdge", id: id(4) },
        { op: "updateEdge", id: id(5), set: { targetId: id(3) } },
        move(3, null),
        { op: "removeEdge", id: id(5) },
      ],
      [remove(2), remove(1)],
    );

    expect(result.operations).toEqual([]);
    expect(result.conflicts).toEqual([
      { entity: "node", id: id(3), reason: "missing" },
      { entity: "edge", id: id(4), reason: "missing" },
      { entity: "edge", id: id(5), reason: "missing" },
    ]);
  });

  it("reports missing for an edit to something removed since", () => {
    const result = reversal(build(addNode(1)), [rename(1, "Mine")], [remove(1)]);

    expect(result.conflicts).toEqual([{ entity: "node", id: id(1), reason: "missing" }]);
  });

  it("has nothing to do for what was added and has since been removed", () => {
    const result = reversal(build(), [addNode(1), addEdge(2, 1, 1)], [remove(1)]);

    expect(result).toMatchObject({ operations: [], conflicts: [] });
  });

  it("keeps a node that someone else put back differently", () => {
    const result = reversal(build(addNode(1)), [remove(1)], [addNode(1, { name: "Theirs" })]);

    expect(result.conflicts).toEqual([{ entity: "node", id: id(1), reason: "changed" }]);
    expect(result.graph.nodes.get(id(1))?.name).toBe("Theirs");
  });

  it("does not take a node over the property limit", () => {
    const properties = (prefix: string, count: number): Properties =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}${i}`, text("v")]));
    const graph = build(addNode(1, { properties: properties("p", LIMITS.properties) }));

    const result = reversal(
      graph,
      [{ op: "updateNode", id: id(1), set: { name: "Mine" }, properties: { p0: null } }],
      [{ op: "updateNode", id: id(1), properties: { theirs: text("v") } }],
    );

    expect(result.conflicts).toEqual([{ entity: "node", id: id(1), reason: "changed" }]);
    expect(result.graph.nodes.get(id(1))?.name).toBe("Node 1");
    expect(Object.keys(result.graph.nodes.get(id(1))?.properties ?? {})).toHaveLength(LIMITS.properties);
  });

  it("reverses a batch that edits, removes and re-adds the same things", () => {
    const graph = build(addNode(1, { properties: { a: text("a") } }), addNode(2), addEdge(3, 1, 2));

    const result = reversal(graph, [
      { op: "updateNode", id: id(1), set: { name: "First" }, properties: { b: text("b") } },
      remove(1),
      addNode(1, { name: "Second", properties: { c: text("c") } }),
      { op: "updateNode", id: id(1), properties: { a: text("again") } },
      addNode(4),
      remove(4),
    ]);

    expect(result.conflicts).toEqual([]);
    expect(result.graph).toEqual(graph);
  });

  it("restores a node without the properties it was given just before it was removed", () => {
    const graph = build(addNode(1), addEdge(2, 1, 1));

    const result = reversal(graph, [
      { op: "updateNode", id: id(1), properties: { a: text("a") } },
      { op: "updateEdge", id: id(2), properties: { a: text("a") } },
      remove(1),
    ]);

    expect(result.conflicts).toEqual([]);
    expect(result.graph).toEqual(graph);
  });

  it("gives back the change when its reversal is reversed", () => {
    const graph = build(addNode(1), addNode(2, { parentId: id(1) }), addEdge(3, 1, 2));
    const change: Operation[] = [remove(1), addNode(4), { op: "updateModel", set: { name: "Store" } }];
    const changed = applied(graph, change);

    const undone = reversal(graph, change);
    const redone = planReversal(undone.graph, undone.effects);

    expect(redone.conflicts).toEqual([]);
    expect(applied(undone.graph, redone.operations).graph).toEqual(changed.graph);
  });
});
