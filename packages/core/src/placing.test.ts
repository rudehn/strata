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
});
