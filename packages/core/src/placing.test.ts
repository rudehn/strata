import { describe, expect, it } from "vitest";
import { addEdge, addNode, applied, id, quickest } from "./testFixtures.ts";
import { emptyGraph, placeNodes } from "./index.ts";
import type { Graph, Operation, Rect } from "./index.ts";

const build = (...operations: Operation[]): Graph => applied(emptyGraph("Shop"), operations).graph;
const unplaced = { x: null, y: null };
const isNew = (n: number, parentId: string | null = null) => addNode(n, { ...unplaced, parentId });

const overlapping = (a: Rect, b: Rect) =>
  a.x < b.x + b.width + 16 && b.x < a.x + a.width + 16 && a.y < b.y + b.height + 16 && b.y < a.y + a.height + 16;

/** Places the nodes, having checked that each is then clear of all else in its layer, and is so every time. */
function place(graph: Graph, numbers: number[]) {
  const ids = numbers.map(id);
  const operations = placeNodes(graph, ids);
  expect(placeNodes(graph, ids)).toEqual(operations);
  const placed = applied(graph, operations).graph;
  for (const each of ids) {
    const card = placed.nodes.get(each)!;
    expect([card.x! % 8, card.y! % 8].map(Math.abs)).toEqual([0, 0]);
    for (const other of placed.nodes.values()) {
      if (other.id === each || other.parentId !== card.parentId || other.x === null) continue;
      expect(overlapping(card as Rect, other as Rect)).toBe(false);
    }
  }
  return (n: number) => {
    const { x, y } = placed.nodes.get(id(n))!;
    return { x: x!, y: y! };
  };
}

describe("placeNodes", () => {
  it("puts the first node of a layer at 0,0, and one that connects to nothing beside what is there", () => {
    expect(place(build(isNew(1)), [1])(1)).toEqual({ x: 0, y: 0 });
    const graph = build(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 400 }), isNew(3));
    const at = place(graph, [3]);
    expect(at(3).x).toBeGreaterThan(184);
    expect(at(3).y).toBe(0);
  });

  it("puts a node right of what it connects to in its layer, whichever way the connection points", () => {
    const graph = build(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 400 }), isNew(3), addEdge(11, 3, 2));
    const at = place(graph, [3]);
    expect(at(3).x).toBeGreaterThan(184);
    expect(at(3).x).toBeLessThan(300);
    expect(at(3).y).toBe(400);
  });

  it("counts a connection to something inside a card of the layer", () => {
    const graph = build(
      addNode(1, { x: 0, y: 0 }),
      addNode(2, { x: 0, y: 400 }),
      addNode(4, { parentId: id(2) }),
      isNew(3),
      addEdge(11, 4, 3),
    );
    expect(place(graph, [3])(3).y).toBe(400);
  });

  it("places new nodes that connect to each other one after another from the one connected to what exists", () => {
    const graph = build(
      addNode(1, { x: 0, y: 400 }),
      addNode(2, { x: 0, y: 0 }),
      isNew(5),
      isNew(4),
      isNew(3),
      addEdge(11, 5, 4),
      addEdge(12, 4, 3),
      addEdge(13, 3, 1),
    );
    const at = place(graph, [5, 4, 3]);
    expect([at(3).y, at(4).y, at(5).y]).toEqual([400, 400, 400]);
    expect(at(3).x).toBeLessThan(at(4).x);
    expect(at(4).x).toBeLessThan(at(5).x);
  });

  it("places each layer by itself, and keeps clear of nodes that have no position of their own", () => {
    const graph = build(addNode(1, { x: 0, y: 0 }), addNode(2, { ...unplaced, parentId: id(1) }), isNew(3, id(1)), isNew(4));
    const at = place(graph, [3, 4]);
    // Node 2 is drawn at 0,0 of its layer.
    expect(at(3).x).toBeGreaterThan(184);
    expect(at(4).x).toBeGreaterThan(184);
  });

  it("changes nothing that it was not asked to place, and nothing for a node that is not there", () => {
    const graph = build(addNode(1), isNew(2));
    expect(placeNodes(graph, [id(9)])).toEqual([]);
    expect(placeNodes(graph, [id(2)]).map((operation) => operation.op === "updateNode" && operation.id)).toEqual([id(2)]);
  });

  // A stored model may hold any finite position and any positive size.
  it.each<[string, Partial<Rect>]>([
    ["a card a million across", { width: 1_000_000, height: 1_000_000 }],
    ["a card that covers everything", { x: -1e300, y: -1e300, width: 1e308, height: 1e308 }],
    ["a card far off", { x: 1e300, y: 0 }],
    ["a card far off the other way", { x: -1e300, y: -1e300 }],
    ["a card endlessly wide", { width: 1e300 }],
    ["a card endlessly high", { height: 1e300 }],
    ["a card just beyond the squares", { x: 3e8, y: 3e8 }],
  ])("is not stalled by %s", { timeout: 20_000 }, (_, odd) => {
    const graph = build(
      addNode(1, { x: 0, y: 0, ...odd }),
      isNew(2),
      isNew(3),
      addNode(4, { ...unplaced, width: odd.width ?? 184, height: odd.height ?? 64 }),
      addEdge(11, 1, 3),
    );
    let operations: Operation[] = [];

    expect(quickest(() => (operations = placeNodes(graph, [id(2), id(3), id(4)])))).toBeLessThan(200);

    const placed = applied(graph, operations).graph;
    for (const n of [2, 3, 4]) {
      const { x, y } = placed.nodes.get(id(n))!;
      // Where the canvas can still take someone, and not out where the odd card is.
      expect(Math.abs(x!)).toBeLessThanOrEqual(2e6);
      expect(Math.abs(y!)).toBeLessThanOrEqual(2e6);
    }
  });

  it.each<[string, Partial<Rect>]>([
    ["covers everything", { x: -1e300, y: -1e300, width: 1e308, height: 1e308 }],
    ["has to be got far round", { x: -5e7, y: -5e7, width: 2e8, height: 2e8 }],
  ])("places 500 nodes in time where a card %s", { timeout: 20_000 }, (_, odd) => {
    const many = Array.from({ length: 500 }, (_, i) => 100 + i);
    const graph = build(addNode(1, odd), ...many.map((n) => isNew(n)));

    expect(quickest(() => placeNodes(graph, many.map(id)))).toBeLessThan(200);
  });

  it.each<[string, (i: number) => number]>([
    ["wider", (i) => 100 + i],
    ["narrower", (i) => 700 - i],
  ])("is as quick where each of 499 nodes is %s than the last and there is no room", { timeout: 60_000 }, (_, width) => {
    const many = Array.from({ length: 499 }, (_, i) => 100 + i);
    const covering = addNode(1, { x: -1e300, y: -1e300, width: 1e308, height: 1e308 });
    const graph = build(covering, ...many.map((n, i) => addNode(n, { ...unplaced, width: width(i) })));

    expect(quickest(() => placeNodes(graph, many.map(id)))).toBeLessThan(200);
  });

  it("keeps clear of a card a million across", () => {
    const graph = build(addNode(1, { x: 0, y: 0, width: 1_000_000, height: 1_000_000 }), isNew(2), addEdge(11, 1, 2));
    place(graph, [2]);
  });

  it("takes under 200 ms in a model that is very deep", { timeout: 20_000 }, () => {
    const deep = Array.from({ length: 5000 }, (_, i) => addNode(i + 1, { parentId: i === 0 ? null : id(i) }));
    const edges = Array.from({ length: 20_000 }, (_, i) => addEdge(10_000 + i, 4000 + (i % 1000), 5000 - (i % 999)));
    const graph = build(...deep, isNew(6000, id(2500)), ...edges, addEdge(40_000, 6000, 5000));
    let operations: Operation[] = [];

    expect(quickest(() => (operations = placeNodes(graph, [id(6000)])))).toBeLessThan(200);

    // Right of node 2501, which is the card of its layer that the connection goes into.
    expect(operations).toEqual([{ op: "updateNode", id: id(6000), set: { x: 248, y: 0 } }]);
  });

  // Ten thousand cards edge to edge, so that there is no room among them.
  const block = Array.from({ length: 10_000 }, (_, i) =>
    addNode(i + 1, { x: (i % 100) * 208, y: Math.floor(i / 100) * 88 }),
  );
  const fresh = Array.from({ length: 500 }, (_, i) => 20_000 + i);

  it.each<[string, (n: number, i: number) => Operation | null]>([
    ["connect to nothing", () => null],
    ["all connect to one in the middle", (n, i) => addEdge(40_000 + i, 5_050, n)],
    ["each connect to another in the middle", (n, i) => addEdge(40_000 + i, 2_001 + i * 11, n)],
    ["connect in a chain", (n, i) => addEdge(40_000 + i, i === 0 ? 5_050 : n - 1, n)],
  ])("takes under 200 ms for 500 nodes that %s, in a layer of 10,000", { timeout: 20_000 }, (_, connection) => {
    const edges = fresh.flatMap((n, i) => connection(n, i) ?? []);
    const graph = build(...block, ...fresh.map((n) => isNew(n)), ...edges);
    const ids = fresh.map(id);

    let operations: Operation[] = [];
    expect(quickest(() => (operations = placeNodes(graph, ids)))).toBeLessThan(200);

    const cards = [...applied(graph, operations).graph.nodes.values()] as (Rect & { id: string })[];
    const added = new Set(ids);
    for (const card of cards.filter((each) => added.has(each.id))) {
      expect(cards.filter((other) => other !== card && overlapping(card, other))).toEqual([]);
    }
  });

  it.each([
    ["removed", { op: "removeNode" as const, id: id(2) }],
    ["moved into another", { op: "updateNode" as const, id: id(2), set: { parentId: id(1), x: 0, y: 0 } }],
  ])("keeps off where a node was that is only proposed to be %s", (_, operation) => {
    // Right of the first is where the second is, and where the new one would go without it.
    const before = build(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 248, y: 0 }));
    const proposed = applied(before, [operation, isNew(3)]).graph;
    const at = applied(proposed, placeNodes(proposed, [id(3)], before)).graph.nodes.get(id(3))!;
    expect(overlapping(at as Rect, before.nodes.get(id(2)) as Rect)).toBe(false);
  });

  it("keeps off where a removed node without a position of its own was drawn", () => {
    const before = build(addNode(1, unplaced));
    const proposed = applied(before, [{ op: "removeNode", id: id(1) }, isNew(2)]).graph;
    const at = applied(proposed, placeNodes(proposed, [id(2)], before)).graph.nodes.get(id(2))!;
    const drawn = place(before, [1])(1);
    expect(overlapping(at as Rect, { ...before.nodes.get(id(1))!, ...drawn })).toBe(false);
  });
});
