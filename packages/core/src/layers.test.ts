import { describe, expect, it } from "vitest";
import { edge, id, node } from "./testFixtures.ts";
import { connectionsFromInside, layerView, pathTo } from "./index.ts";
import type { Graph, GraphEdge, LayerView } from "./index.ts";

// Nodes and edges are written as their numbers, which keeps each expectation on a line.
type Parents = Record<number, number | null>;

function model(parents: Parents, edges: GraphEdge[] = []): Graph {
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
