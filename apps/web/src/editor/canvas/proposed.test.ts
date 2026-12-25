import { emptyGraph, layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { boxesOf } from "./elements.ts";
import { drawnOver, overlayOf } from "./proposed.ts";

const node = (id: string, x: number, parentId: string | null = null, more: Partial<GraphNode> = {}): GraphNode => ({
  id,
  parentId,
  type: "",
  name: id.toUpperCase(),
  description: "",
  properties: {},
  x,
  y: 0,
  width: 184,
  height: 64,
  ...more,
});
const edge = (id: string, sourceId: string, targetId: string, type = "cable"): GraphEdge => ({
  id,
  sourceId,
  targetId,
  type,
  name: "",
  color: null,
  pattern: null,
  properties: {},
});
const graphOf = (nodes: GraphNode[], edges: GraphEdge[] = []): Graph => ({
  ...emptyGraph("Shop"),
  nodes: new Map(nodes.map((each) => [each.id, each])),
  edges: new Map(edges.map((each) => [each.id, each])),
});
/** The graph with these put in, or taken out. */
function changed(graph: Graph, put: (GraphNode | GraphEdge)[], out: string[] = []): Graph {
  const nodes = new Map(graph.nodes);
  const edges = new Map(graph.edges);
  for (const each of put) {
    if ("sourceId" in each) edges.set(each.id, each);
    else nodes.set(each.id, each);
  }
  for (const id of out) {
    nodes.delete(id);
    edges.delete(id);
  }
  return { ...graph, nodes, edges };
}

const nowhere = new Map<string, { x: number; y: number }>();
const over = (graph: Graph, proposed: Graph, layer: string | null = null) => overlayOf(graph, proposed, layer, nowhere);

const [a, b, c] = [node("a", 0), node("b", 400), node("c", 800)];
const inB = node("d", 0, "b");
const graph = graphOf([a, b, c, inB], [edge("ab", "a", "b")]);

describe("what a proposal adds to a layer", () => {
  it("has a copy of a new node, and how much is in it", () => {
    const proposed = changed(graph, [node("n", 1200), node("m", 0, "n")]);

    expect(over(graph, proposed).ghosts).toEqual([
      { node: proposed.nodes.get("n"), kind: "added", position: { x: 1200, y: 0 }, inside: 1 },
    ]);
  });

  it("has a new connection, on its own although it would be drawn as one with another", () => {
    const proposed = changed(graph, [edge("ad", "a", "d")]);

    const overlay = over(graph, proposed);

    // The same cards as "ab" joins: it ends inside b.
    expect(overlay.lines).toMatchObject([{ edge: proposed.edges.get("ad"), sourceId: "a", targetId: "b" }]);
    expect(overlay.lines).toHaveLength(1);
    expect(overlay.marks.size).toBe(0);
  });

  it("has a new connection of a type that is hidden, which the overlay knows nothing of", () => {
    const proposed = changed(graph, [edge("ac", "a", "c", "radio")]);

    expect(over(graph, proposed).lines.map(({ edge }) => edge.id)).toEqual(["ac"]);
  });

  it("marks what is changed, and leaves what is not", () => {
    const proposed = changed(graph, [{ ...a, name: "Lathe" }, { ...graph.edges.get("ab")!, name: "feeds" }]);

    const overlay = over(graph, proposed);

    expect([...overlay.marks]).toEqual([
      ["a", "changed"],
      ["ab", "changed"],
    ]);
    expect(overlay.ghosts).toEqual([]);
    expect(overlay.lines).toEqual([]);
  });

  it("marks a change of a property or a size", () => {
    const proposed = changed(graph, [
      { ...a, properties: { weight: { kind: "number", value: 3 } } },
      { ...c, width: 240 },
    ]);

    expect([...over(graph, proposed).marks.keys()]).toEqual(["a", "c"]);
  });

  it("marks what is removed, with its connections", () => {
    const proposed = changed(graph, [], ["a", "ab"]);

    expect([...over(graph, proposed).marks]).toEqual([
      ["a", "removed"],
      ["ab", "removed"],
    ]);
  });

  it("marks a node that moves, and has a copy where it would be", () => {
    const proposed = changed(graph, [{ ...a, x: 40, y: 200 }]);

    const overlay = over(graph, proposed);

    expect([...overlay.marks]).toEqual([["a", "moved"]]);
    expect(overlay.ghosts).toEqual([
      { node: proposed.nodes.get("a"), kind: "moved", position: { x: 40, y: 200 }, inside: undefined },
    ]);
  });

  it("marks a node moved to another layer in the one, and copies it in the other", () => {
    const proposed = changed(graph, [{ ...a, parentId: "c" }]);

    const out = over(graph, proposed);
    const into = over(graph, proposed, "c");

    expect([...out.marks]).toEqual([["a", "moved"]]);
    expect(out.ghosts).toEqual([]);
    expect(into.ghosts).toMatchObject([{ kind: "moved", node: { id: "a" } }]);
  });

  it("draws no new line for the connections of a container that moves", () => {
    const proposed = changed(graph, [{ ...b, x: 440 }]);

    const overlay = over(graph, proposed);

    expect(overlay.lines).toEqual([]);
    expect([...overlay.marks]).toEqual([["b", "moved"]]);
  });

  it("marks a connection given another end, and draws the one it would be", () => {
    const proposed = changed(graph, [{ ...graph.edges.get("ab")!, targetId: "c" }]);

    const overlay = over(graph, proposed);

    expect([...overlay.marks]).toEqual([["ab", "changed"]]);
    expect(overlay.lines).toMatchObject([{ sourceId: "a", targetId: "c" }]);
  });

  it("is all of a layer that only the proposal has", () => {
    const proposed = changed(graph, [node("n", 1200), node("m", 0, "n"), node("o", 400, "n"), edge("mo", "m", "o")]);

    const overlay = over(graph, proposed, "n");

    expect(overlay.ghosts.map(({ node, kind }) => [node.id, kind])).toEqual([
      ["m", "added"],
      ["o", "added"],
    ]);
    expect(overlay.lines).toMatchObject([{ sourceId: "m", targetId: "o" }]);
  });

  it("shows what was moved into a new layer as moved there, with the connections between them", () => {
    const proposed = changed(graph, [node("n", 1200), { ...a, parentId: "n" }, { ...c, parentId: "n" }, edge("ac", "a", "c")]);

    const overlay = over(graph, proposed, "n");

    expect(overlay.ghosts.map(({ kind }) => kind)).toEqual(["moved", "moved"]);
    // "ab" too, which now leads out of the new layer to what "a" was connected to.
    expect(overlay.lines.map(({ edge }) => edge.id)).toEqual(["ab", "ac"]);
  });

  it("tells the connections there already are from those it adds or gives another end", () => {
    const moved = changed(graph, [node("n", 0), node("a", 0, "n"), node("b", 400, "n"), edge("ad", "a", "d")]);

    expect(over(graph, moved, "n").lines.map(({ edge, quiet }) => [edge.id, quiet])).toEqual([
      ["ab", true],
      ["ad", false],
    ]);
  });

  it("has the connections of what it moves into a layer, and none of what only moves in it", () => {
    const connected = graphOf([a, b, c, inB], [edge("ac", "a", "c"), edge("cd", "c", "d")]);
    const into = changed(connected, [node("c", 0, "b")]);
    const within = changed(connected, [node("c", 1200)]);

    expect(over(connected, into, "b").lines.map(({ edge, quiet }) => [edge.id, quiet])).toEqual([
      ["ac", true],
      ["cd", true],
    ]);
    expect(over(connected, within).lines).toEqual([]);
  });

  it("says how much would be inside a card that has nothing inside it", () => {
    const proposed = changed(graph, [node("n", 0, "a"), node("m", 0, "b")]);

    // b has something inside as it is, which its card says.
    expect([...over(graph, proposed).inside]).toEqual([["a", 1]]);
  });

  it("is nothing where there is no proposal", () => {
    const overlay = over(graph, graph);

    expect(overlay).toEqual({ ghosts: [], lines: [], marks: new Map(), inside: new Map(), whole: false });
    expect(over(graph, graph)).toBe(overlay);
  });

  it("is the same object for as long as it says the same", () => {
    const proposed = changed(graph, [node("n", 1200)]);
    const first = over(graph, proposed);

    expect(over(graph, proposed)).toBe(first);
    // Renamed somewhere that the proposal does not touch, in both.
    const renamed = { ...inB, name: "Drawer" };
    expect(over(changed(graph, [renamed]), changed(proposed, [renamed]))).toBe(first);
    expect(over(graph, changed(proposed, [node("n", 1240)]))).not.toBe(first);
  });
});

describe("where it is drawn over the cards", () => {
  const view = layerView(graph, null);
  const boxes = boxesOf(view.nodes, nowhere);
  const drawn = (proposed: Graph) => drawnOver(over(graph, proposed), view, boxes);

  it("gives a copy the node's own id, unless the card of that node is there", () => {
    const { cards } = drawn(changed(graph, [node("n", 1200), { ...a, y: 200 }]));

    expect(cards.map(({ id, kind }) => [id, kind])).toEqual([
      ["proposed:a", "moved"],
      ["n", "added"],
    ]);
  });

  it("ends a new line at the copy of a node that moves, and else at the card", () => {
    const { lines } = drawn(changed(graph, [{ ...a, y: 200 }, edge("ac", "a", "c")]));

    expect(lines).toMatchObject([{ id: "ac", sourceId: "proposed:a", targetId: "c" }]);
  });

  it("gives a line that goes by the id of a drawn one an id of its own", () => {
    const { lines } = drawn(changed(graph, [{ ...graph.edges.get("ab")!, targetId: "c" }]));

    expect(lines.map(({ id }) => id)).toEqual(["proposed:ab"]);
  });

  it("stands in, beside the layer, for what a new line leads out to", () => {
    const layer = "b";
    const inside = layerView(graph, layer);
    const insideBoxes = boxesOf(inside.nodes, nowhere);
    const proposed = changed(graph, [edge("cd", "c", "d")]);

    const { cards, lines } = drawnOver(over(graph, proposed, layer), inside, insideBoxes);

    expect(cards).toMatchObject([{ id: "c", kind: "outside" }]);
    // It leads in, so it stands to the left, level with what it leads to.
    expect(cards[0]!.box.x).toBeLessThan(insideBoxes.get("d")!.x - cards[0]!.box.width);
    expect(cards[0]!.box.y).toBe(0);
    expect(lines).toMatchObject([{ sourceId: "c", targetId: "d" }]);
  });

  it("keeps stand-ins that it adds clear of each other", () => {
    const layer = "b";
    const inside = layerView(graph, layer);
    const proposed = changed(graph, [edge("ad", "a", "d"), edge("cd", "c", "d")]);
    const { cards } = drawnOver(over(graph, proposed, layer), inside, boxesOf(inside.nodes, nowhere));

    expect(cards.map(({ id }) => id)).toEqual(["a", "c"]);
    const [first, second] = cards.map(({ box }) => box);
    expect(second!.y >= first!.y + first!.height || first!.y >= second!.y + second!.height).toBe(true);
  });
});
