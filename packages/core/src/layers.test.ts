import { describe, expect, it } from "vitest";
import { edge, id, node } from "./testFixtures.ts";
import { connectionsFromInside, layerView, pathTo } from "./index.ts";
import type { Graph, GraphEdge, GraphNode, LayerView } from "./index.ts";

// Nodes and edges are written as their numbers, which keeps each expectation on a line.
type Parents = Record<number, number | null>;

/** A graph whose maps a test may go on filling. */
type Model = Graph & { nodes: Map<string, GraphNode>; edges: Map<string, GraphEdge> };

function model(parents: Parents, edges: GraphEdge[] = []): Model {
  const nodes = Object.entries(parents).map(([n, parent]) =>
    node(Number(n), { parentId: parent === null ? null : id(parent) }),
  );
  return {
    name: "Shop",
    description: "",
    nodes: new Map(nodes.map((each) => [each.id, each])),
    edges: new Map(edges.map((each) => [each.id, each])),
  };
}

const number = (text: string): number => Number(text.slice(-12));

/** Each line as `source>target: edges`. */
function seen(view: LayerView) {
  return {
    nodes: view.nodes.map((each) => number(each.id)),
    standIns: view.standIns.map((each) => number(each.id)),
    lines: view.lines.map(
      (line) =>
        `${number(line.sourceId)}>${number(line.targetId)}: ${line.edges.map((each) => number(each.id)).join(",")}`,
    ),
  };
}

const view = (graph: Graph, layer: number | null, hidden?: ReadonlySet<string>) =>
  seen(layerView(graph, layer === null ? null : id(layer), hidden));

describe("what a layer draws", () => {
  it("shows the nodes directly inside, and the top of the model for null", () => {
    const graph = model({ 1: null, 2: 1, 3: 2, 4: null });

    expect(view(graph, null).nodes).toEqual([1, 4]);
    expect(view(graph, 1).nodes).toEqual([2]);
    expect(view(graph, 3)).toEqual({ nodes: [], standIns: [], lines: [] });
  });

  it("counts what is directly inside each node that holds any", () => {
    const graph = model({ 1: null, 2: 1, 3: 1, 4: 2, 5: null });

    expect([...layerView(graph, null).inside]).toEqual([[id(1), 2]]);
    expect([...layerView(graph, id(1)).inside]).toEqual([[id(2), 1]]);
  });

  it("draws a deeper end to the visible node that holds it", () => {
    const graph = model({ 1: null, 2: 1, 3: 2, 4: null }, [edge(20, 3, 4)]);

    expect(view(graph, null).lines).toEqual(["1>4: 20"]);
  });

  it("does not draw a connection within one visible node", () => {
    const graph = model({ 1: null, 2: 1, 3: 1 }, [edge(20, 2, 3), edge(21, 1, 2), edge(22, 3, 1), edge(23, 2, 2)]);

    expect(view(graph, null).lines).toEqual([]);
  });

  it("draws a connection from a visible node to itself", () => {
    const graph = model({ 1: null, 2: 1 }, [edge(20, 1, 1), edge(21, 2, 2)]);

    expect(view(graph, null).lines).toEqual(["1>1: 20"]);
    expect(view(graph, 1).lines).toEqual(["2>2: 21"]);
  });

  it("does not draw a connection with no end in the layer, the open node's own included", () => {
    const graph = model({ 1: null, 2: 1, 3: null, 4: null }, [edge(20, 3, 4), edge(21, 1, 3), edge(22, 1, 1)]);

    expect(view(graph, 1)).toEqual({ nodes: [2], standIns: [], lines: [] });
  });

  it("draws a connection between the open node and something inside it", () => {
    const graph = model({ 1: null, 2: 1 }, [edge(20, 1, 2), edge(21, 2, 1)]);

    expect(view(graph, null).lines).toEqual([]);
    expect(view(graph, 1)).toEqual({ nodes: [2], standIns: [1], lines: ["1>2: 20", "2>1: 21"] });
  });

  it("shows a connection from a node to its grandchild in the layers inside it", () => {
    const graph = model({ 1: null, 2: 1, 3: 2 }, [edge(20, 1, 3)]);

    expect(view(graph, null).lines).toEqual([]);
    expect(view(graph, 1)).toEqual({ nodes: [2], standIns: [1], lines: ["1>2: 20"] });
    expect(view(graph, 2)).toEqual({ nodes: [3], standIns: [1], lines: ["1>3: 20"] });
  });
});

describe("stand-ins", () => {
  // 1 holds 2 and 5. 2 holds 3, the open layer's content. 5 holds 6. 7 holds 8, which holds 9.
  const parents: Parents = { 1: null, 2: 1, 3: 2, 5: 1, 6: 5, 7: null, 8: 7, 9: 8 };

  it("stands in the outermost container that does not also hold the layer", () => {
    const graph = model(parents, [edge(20, 3, 9), edge(21, 6, 3)]);

    expect(view(graph, 2)).toEqual({ nodes: [3], standIns: [7, 5], lines: ["3>7: 20", "5>3: 21"] });
  });

  it("stands in the node itself when no other container qualifies", () => {
    const graph = model(parents, [edge(20, 3, 5), edge(21, 3, 7)]);

    expect(view(graph, 2)).toEqual({ nodes: [3], standIns: [5, 7], lines: ["3>5: 20", "3>7: 21"] });
  });

  it("lets the open node and its containers stand in for themselves", () => {
    const graph = model(parents, [edge(20, 3, 2), edge(21, 1, 3)]);

    expect(view(graph, 2)).toEqual({ nodes: [3], standIns: [2, 1], lines: ["3>2: 20", "1>3: 21"] });
  });

  it("lists a stand-in once however many connections reach it", () => {
    const graph = model(parents, [edge(20, 3, 7), edge(21, 9, 3)]);

    expect(view(graph, 2).standIns).toEqual([7]);
  });
});

describe("combined connections", () => {
  // 1 holds 2, which holds 3. 4 holds 5.
  const parents: Parents = { 1: null, 2: 1, 3: 2, 4: null, 5: 4 };

  it("combines moved ends and keeps a connection between its own two ends apart", () => {
    const graph = model(parents, [edge(20, 2, 4), edge(21, 1, 4), edge(22, 3, 5)]);

    expect(view(graph, null).lines).toEqual(["1>4: 20,22", "1>4: 21"]);
    expect(layerView(graph, null).lines.map((line) => line.id)).toEqual([`${id(1)}>${id(4)}`, id(21)]);
  });

  it("gives one moved connection alone its own id", () => {
    const graph = model(parents, [edge(20, 2, 4)]);

    expect(layerView(graph, null).lines.map((line) => line.id)).toEqual([id(20)]);
  });

  it("keeps each of several connections between the same two visible nodes on its own", () => {
    const graph = model(parents, [edge(20, 1, 4), edge(21, 1, 4)]);

    expect(view(graph, null).lines).toEqual(["1>4: 20", "1>4: 21"]);
  });

  it("does not combine opposite directions", () => {
    const graph = model(parents, [edge(20, 2, 4), edge(21, 5, 1)]);

    expect(view(graph, null).lines).toEqual(["1>4: 20", "4>1: 21"]);
  });

  it("combines at a stand-in", () => {
    const graph = model(parents, [edge(20, 2, 5), edge(21, 2, 4), edge(22, 2, 5)]);

    expect(view(graph, 1).lines).toEqual(["2>4: 20,22", "2>4: 21"]);
  });
});

describe("hidden types", () => {
  it("leaves hidden connections out, with the stand-ins only they made", () => {
    const graph = model({ 1: null, 2: 1, 3: null, 4: null }, [edge(20, 2, 3, { type: "member" }), edge(21, 2, 4)]);

    expect(view(graph, 1, new Set(["member"]))).toEqual({ nodes: [2], standIns: [4], lines: ["2>4: 21"] });
    expect(view(graph, 1, new Set([""]))).toEqual({ nodes: [2], standIns: [3], lines: ["2>3: 20"] });
  });
});

describe("the side a stand-in is on", () => {
  const sides = (graph: Graph, layer: number, hidden?: ReadonlySet<string>) =>
    Object.fromEntries([...layerView(graph, id(layer), hidden).sideOf].map(([each, side]) => [number(each), side]));
  const parents: Parents = { 1: null, 2: 1, 3: 1, 4: null };

  it("is the left when more of its connections lead into the layer than out of it", () => {
    expect(sides(model(parents, [edge(20, 4, 2)]), 1)).toEqual({ 4: "left" });
    expect(sides(model(parents, [edge(20, 4, 2), edge(21, 4, 3), edge(22, 2, 4)]), 1)).toEqual({ 4: "left" });
  });

  it("is the right otherwise, a tie included", () => {
    expect(sides(model(parents, [edge(20, 2, 4)]), 1)).toEqual({ 4: "right" });
    expect(sides(model(parents, [edge(20, 4, 2), edge(21, 2, 4)]), 1)).toEqual({ 4: "right" });
  });

  it("does not count hidden types", () => {
    const graph = model(parents, [edge(20, 4, 2), edge(21, 2, 4, { type: "a" }), edge(22, 3, 4, { type: "a" })]);

    expect(sides(graph, 1)).toEqual({ 4: "right" });
    expect(sides(graph, 1, new Set(["a"]))).toEqual({ 4: "left" });
  });
});

describe("what is left out of a side", () => {
  // 1 is open and holds 2 and 3. Those from 100 on are outside it, at the top.
  const inside: Parents = { 1: null, 2: 1, 3: 1 };
  const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

  /** A model with these outside, each with as many connections into 2 as is said, or out of it when negative. */
  function crowd(counts: Record<number, number>, extra: GraphEdge[] = []): Model {
    let next = 1000;
    const edges = Object.entries(counts).flatMap(([n, count]) =>
      range(0, Math.abs(count)).map(() => (count > 0 ? edge(next++, Number(n), 2) : edge(next++, 2, Number(n)))),
    );
    const outside = Object.fromEntries(Object.keys(counts).map((n) => [n, null]));
    return model({ ...inside, ...outside }, [...edges, ...extra]);
  }
  const each = (from: number, count: number, connections = 1) =>
    Object.fromEntries(range(from, count).map((n) => [n, connections]));
  const folded = (graph: Graph, layer = 1) =>
    Object.fromEntries(layerView(graph, id(layer)).more.map((card) => [card.id, card.nodes.map((n) => number(n.id))]));

  it("shows all of 12 on a side", () => {
    const view = layerView(crowd(each(100, 12)), id(1));

    expect(view.more).toEqual([]);
    expect(view.standIns).toHaveLength(12);
  });

  it("shows 11 of 13 and a card for the other 2", () => {
    const graph = crowd(each(100, 13));
    const view = layerView(graph, id(1));

    expect(view.standIns.map((n) => number(n.id))).toEqual(range(100, 11));
    expect(folded(graph)).toEqual({ "more:left": [111, 112] });
    expect(view.sideOf.get("more:left")).toBe("left");
  });

  it("keeps the ones with the most connections, whichever way they lead", () => {
    const graph = crowd({ ...each(100, 13), 111: 3, 112: 2 });

    expect(folded(graph)).toEqual({ "more:left": [109, 110] });
  });

  it("goes by name between equals, with numbers in names counted as numbers", () => {
    const graph = crowd(each(100, 13));
    const names = ["9", "10", "2", "b", "A", "d", "c", "e", "f", "g", "h", "i", "j"];
    for (const [i, name] of names.entries()) graph.nodes.set(id(100 + i), node(100 + i, { name }));

    // 2, 9, 10, A, b, c, d, e, f, g, h; then i and j.
    expect(folded(graph)).toEqual({ "more:left": [111, 112] });
    graph.nodes.set(id(102), node(102, { name: "z" }));
    expect(folded(graph)).toEqual({ "more:left": [112, 102] });
  });

  it("never folds the open node", () => {
    const graph = crowd({ ...each(100, 13, 2) }, [edge(20, 1, 2)]);

    const view = layerView(graph, id(1));

    expect(view.standIns.map((n) => number(n.id))).toContain(1);
    expect(view.standIns).toHaveLength(11);
    expect(folded(graph)["more:left"]).toHaveLength(3);
  });

  it("folds each side on its own", () => {
    const graph = crowd({ ...each(100, 13), ...each(200, 40, -1) });

    expect(folded(graph)["more:left"]).toHaveLength(2);
    expect(folded(graph)["more:right"]).toEqual(range(211, 29));
  });

  it("does not count what is hidden", () => {
    const graph = crowd(each(100, 12), [edge(20, 150, 2, { type: "a" })]);
    graph.nodes.set(id(150), node(150));

    expect(layerView(graph, id(1)).more).toHaveLength(1);
    expect(layerView(graph, id(1), new Set(["a"])).more).toEqual([]);
  });

  it("draws the lines of those left out to their card, together where they join the same", () => {
    // 111 and 112 are folded, the rest having far more. Each of the two leads into 2; 111 also to 3, and 3 to it once.
    const graph = crowd({ ...each(100, 11, 9), 111: 1, 112: 1 }, [edge(20, 111, 3), edge(21, 111, 3), edge(22, 3, 111)]);
    const view = layerView(graph, id(1));
    const toMore = view.lines
      .filter((line) => line.sourceId === "more:left" || line.targetId === "more:left")
      .map((line) => `${line.id.includes(">") ? line.id : number(line.id)}: ${line.edges.length}`);

    expect(toMore).toEqual([`more:left>${id(2)}: 2`, `more:left>${id(3)}: 2`, "22: 1"]);
  });

  it("puts every connection that was drawn in exactly one line", () => {
    const graph = crowd({ ...each(100, 30), ...each(200, 30, -2) }, [edge(20, 100, 3), edge(21, 3, 129), edge(22, 1, 3)]);

    const view = layerView(graph, id(1));

    const drawn = view.lines.flatMap((line) => line.edges.map((e) => e.id));
    expect(drawn.sort()).toEqual([...graph.edges.keys()].sort());
    const cards = new Set([...view.nodes, ...view.standIns, ...view.more].map((card) => card.id));
    for (const line of view.lines) expect(cards.has(line.sourceId) && cards.has(line.targetId), line.id).toBe(true);
    expect(new Set(view.lines.map((line) => line.id)).size).toBe(view.lines.length);
  });

  it("is the same whatever the order of the model's maps", () => {
    const graph = crowd({ ...each(100, 30), ...each(200, 30, -2) });
    const reversed = <T>(map: ReadonlyMap<string, T>) => new Map([...map].reverse());
    const again = { ...graph, nodes: reversed(graph.nodes), edges: reversed(graph.edges) };

    expect(folded(again)).toEqual(folded(graph));
  });
});

describe("the open node's own connections", () => {
  // 5 holds 1, which is open and holds 2. 3 and 4 are elsewhere.
  const parents: Parents = { 5: null, 1: 5, 2: 1, 3: null, 4: 3 };
  const own = (graph: Graph, layer: number | null, hidden?: ReadonlySet<string>) =>
    layerView(graph, layer === null ? null : id(layer), hidden).own.map((e) => number(e.id));

  it("are those to what is outside it, its containers included, hidden types left out", () => {
    const graph = model(parents, [
      edge(20, 1, 3),
      edge(21, 4, 1),
      edge(22, 1, 5),
      edge(23, 1, 4, { type: "a" }),
      edge(24, 1, 2),
      edge(25, 2, 3),
      edge(26, 1, 1),
      edge(27, 3, 4),
    ]);

    expect(own(graph, 1)).toEqual([20, 21, 22, 23]);
    expect(own(graph, 1, new Set(["a"]))).toEqual([20, 21, 22]);
  });

  it("are none at the top", () => {
    expect(own(model(parents, [edge(20, 1, 3)]), null)).toEqual([]);
  });
});

describe("a layer that is not in the model", () => {
  it("shows nothing", () => {
    const graph = model({ 1: null, 2: 1 }, [edge(20, 1, 2)]);

    expect(view(graph, 99)).toEqual({ nodes: [], standIns: [], lines: [] });
  });
});

describe("pathTo", () => {
  const graph = model({ 1: null, 2: 1, 3: 2 });

  it("lists the containers from the outermost down to the node itself", () => {
    expect(pathTo(graph, id(3)).map((each) => number(each.id))).toEqual([1, 2, 3]);
  });

  it("is empty for the top and for a node that is not there", () => {
    expect(pathTo(graph, null)).toEqual([]);
    expect(pathTo(graph, id(99))).toEqual([]);
  });
});

describe("connectionsFromInside", () => {
  /** Each as `edge: inside>outside`. */
  const found = (graph: Graph, of: number) =>
    connectionsFromInside(graph, id(of)).map(
      ({ edge, insideId, outsideId }) => `${number(edge.id)}: ${number(insideId)}>${number(outsideId)}`,
    );
  // 2 and 3 are in 1, 4 is in 3; 5 and 6 are outside, 6 in 5.
  const parents = { 1: null, 2: 1, 3: 1, 4: 3, 5: null, 6: 5 };

  it("lists those that leave and those that come in, saying which end is inside", () => {
    const graph = model(parents, [edge(20, 2, 5), edge(21, 6, 3)]);

    expect(found(graph, 1)).toEqual(["20: 2>5", "21: 3>6"]);
  });

  it("finds an end at any depth, in the model's order", () => {
    const graph = model(parents, [edge(21, 4, 5), edge(20, 5, 2)]);

    expect(found(graph, 1)).toEqual(["21: 4>5", "20: 2>5"]);
    expect(found(graph, 3)).toEqual(["21: 4>5"]);
  });

  it("leaves out those with both ends inside, or both outside", () => {
    const graph = model(parents, [edge(20, 2, 4), edge(21, 2, 2), edge(22, 5, 6), edge(23, 5, 5)]);

    expect(found(graph, 1)).toEqual([]);
  });

  it("leaves out those that touch the node itself", () => {
    const graph = model(parents, [edge(20, 1, 2), edge(21, 4, 1), edge(22, 1, 5), edge(23, 5, 1), edge(24, 1, 1)]);

    expect(found(graph, 1)).toEqual([]);
  });

  it("counts a container of the node as outside it", () => {
    const graph = model(parents, [edge(20, 4, 1)]);

    expect(found(graph, 3)).toEqual(["20: 4>1"]);
  });

  it("lists nothing for a node with nothing inside, or one that is not in the model", () => {
    const graph = model(parents, [edge(20, 2, 5)]);

    expect(found(graph, 5)).toEqual([]);
    expect(found(graph, 2)).toEqual([]);
    expect(found(graph, 99)).toEqual([]);
  });

  it("goes 20,000 deep without running out of stack", () => {
    const chain = Array.from({ length: 20_000 }, (_, i) => node(i, { parentId: i === 0 ? null : id(i - 1) }));
    chain.push(node(20_000));
    const link = edge(30_000, 19_999, 20_000);
    const graph = {
      name: "Deep",
      description: "",
      nodes: new Map(chain.map((each) => [each.id, each])),
      edges: new Map([[link.id, link]]),
    };

    expect(found(graph, 0)).toEqual(["30000: 19999>20000"]);
  });
});
