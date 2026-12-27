import { applyBatch, emptyGraph, LIMITS } from "@strata/core";
import type { Graph, GraphNode, Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { describe, expect, it, vi } from "vitest";
import { addNode as addCard, arrangeNodes, deletionOf, duplicate, moveInto, setLook, swapEnds } from "./actions.ts";
import { randomId } from "../lib/randomId.ts";
import { modelServer } from "./fakeModelServer.ts";
import { createEditorStore } from "./store.ts";

function graph(...operations: Operation[]): Graph {
  const result = applyBatch(emptyGraph("Shop"), operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const select = (nodes: number[], edges: number[] = []) => ({ nodes: new Set(nodes.map(id)), edges: new Set(edges.map(id)) });

describe("what deleting takes that is hidden", () => {
  // Node 2 is inside node 1; node 3 is apart, with one connection of each of two types to 1, and one to 4.
  const model = graph(
    addNode(1, { name: "Shop" }),
    addNode(2, { parentId: id(1) }),
    addNode(3),
    addNode(4),
    addEdge(10, 3, 1, { type: "power" }),
    addEdge(11, 1, 3, { type: "data" }),
    addEdge(12, 3, 4, { type: "data" }),
  );
  const questionFor = (hidden: string[], nodes: number[], edges: number[] = []) =>
    deletionOf(model, select(nodes, edges), [], new Set(hidden))!.question;

  it("says how many of the connections that go are hidden", () => {
    expect(questionFor(["power"], [1])).toBe("Delete Shop? 1 node inside and 2 connections, 1 of them hidden, go with it.");
    expect(questionFor(["power"], [3])).toBe("Delete Node 3? 3 connections, 1 of them hidden, go with it.");
    expect(questionFor(["data"], [4])).toBe("Delete Node 4? 1 hidden connection goes with it.");
    expect(questionFor(["data", "power"], [3])).toBe("Delete Node 3? 3 hidden connections go with it.");
  });

  it("says so of one between two nodes that both go", () => {
    expect(questionFor(["data"], [3, 4])).toBe("Delete 2 nodes? 3 connections, 2 of them hidden, go with them.");
  });

  it("asks even about hidden ones that are selected, which the canvas does not let happen", () => {
    expect(questionFor(["data"], [], [12])).toBe("Delete connection? It is hidden.");
    expect(questionFor(["data"], [], [10, 12])).toBe("Delete 2 connections? 1 of them is hidden.");
  });
});

describe("what deleting the selection does", () => {
  // Node 2 is inside node 1, and node 3 inside node 2; node 4 is apart, and joined to node 2.
  const nested = graph(
    addNode(1, { name: "Shop" }),
    addNode(2, { parentId: id(1) }),
    addNode(3, { parentId: id(2) }),
    addNode(4),
    addEdge(10, 4, 2),
  );

  it("removes what is inside a selected node once only, and says how much goes with it", () => {
    const deletion = deletionOf(nested, select([3, 1, 2]))!;

    expect(deletion.operations).toEqual([{ op: "removeNode", id: id(1) }]);
    expect(deletion.question).toBe("Delete Shop? 2 nodes inside and 1 connection go with it.");
    expect(applyBatch(nested, deletion.operations).ok).toBe(true);
  });

  it("asks nothing when only what is selected goes", () => {
    const pair = graph(addNode(1), addNode(2), addEdge(10, 1, 2));

    expect(deletionOf(pair, select([1, 2], [10]))).toMatchObject({ what: "2 nodes", question: undefined });
    expect(deletionOf(pair, select([], [10]))).toMatchObject({ what: "connection", question: undefined });
  });

  it("speaks of several nodes as them", () => {
    const three = graph(addNode(1), addNode(2), addNode(3), addEdge(10, 1, 3), addEdge(11, 2, 3));

    expect(deletionOf(three, select([1, 2]))!.question).toBe("Delete 2 nodes? 2 connections go with them.");
  });

  it("is nothing when nothing that is there is selected", () => {
    expect(deletionOf(nested, select([9], [99]))).toBeUndefined();
  });
});

describe("choosing how connections look", () => {
  const seven = [10, 11, 12, 13, 14, 15, 16];
  const joined = () => open(addNode(1), addNode(2), ...seven.map((n) => addEdge(n, 1, 2)));
  const colors = (now: Graph) => [...now.edges.values()].map(({ color }) => color);

  it("sets all of them in one change, which one undo takes back", async () => {
    const { server, store, now } = joined();

    expect(setLook(store, seven.map(id), { color: "violet" })).toBeNull();

    expect(colors(now())).toEqual(seven.map(() => "violet"));
    await vi.waitFor(() => expect(server.log).toHaveLength(1));
    expect(server.log[0]!.summary).toBe("Change the color of 7 connections");
    await store.getState().undo();
    expect(colors(now())).toEqual(seven.map(() => null));
  });

  it("lets them go by type again with null, and changes only those that differ", () => {
    const { store, now } = joined();
    setLook(store, [id(10)], { pattern: "dotted" });
    expect(store.getState().undoLabel).toBe("Change the pattern of the connection from Node 1 to Node 2");

    setLook(store, seven.map(id), { pattern: null });

    expect(now().edges.get(id(10))!.pattern).toBeNull();
    expect(store.getState().undoLabel).toBe("Change the pattern of the connection from Node 1 to Node 2");
  });

  it("is no change when they all look so already", () => {
    const { store } = joined();

    setLook(store, seven.map(id), { color: null });

    expect(store.getState().canUndo).toBe(false);
  });
});

describe("adding a node", () => {
  it("gives it no type, which only the person knows", () => {
    const server = modelServer();
    const store = createEditorStore(server.document(), server.client().api, () => {});

    const added = addCard(store, null, { x: 0, y: 0 })!;

    expect(store.getState().graph.nodes.get(added)).toMatchObject({ name: "New node", type: "" });
    store.dispose();
  });
});

describe("what deleting a combined line does", () => {
  const joined = graph(addNode(1), addNode(2), addEdge(10, 1, 2), addEdge(11, 1, 2));
  const line = (...edges: number[]) => ({
    id: "line",
    sourceId: id(1),
    targetId: id(2),
    edges: edges.map((n) => joined.edges.get(id(n))!),
  });

  it("asks first when it stands for several, and not for one of them alone", () => {
    expect(deletionOf(joined, select([], [10, 11]), [line(10, 11)])).toMatchObject({
      what: "2 connections",
      question: "Delete 2 connections? They are drawn as one line here.",
    });
    expect(deletionOf(joined, select([], [10]), [line(10, 11)])!.question).toBeUndefined();
  });
});

/** A tab on a model of these nodes and connections, and the server behind it. */
function open(...operations: Operation[]) {
  const server = modelServer(graph(...operations));
  const tab = server.client();
  const store = createEditorStore(server.document(), tab.api, () => {});
  return { server, store, now: () => store.getState().graph };
}

const at = (graph: Graph, n: number) => {
  const node = graph.nodes.get(id(n))!;
  return { parentId: node.parentId, x: node.x, y: node.y };
};

const apart = (a: GraphNode, b: GraphNode) =>
  a.x! + a.width <= b.x! || b.x! + b.width <= a.x! || a.y! + a.height <= b.y! || b.y! + b.height <= a.y!;

/** That no two nodes of a layer lie on each other. */
function expectNoOverlap(graph: Graph, layer: string | null): void {
  const nodes = [...graph.nodes.values()].filter((node) => node.parentId === layer);
  for (const [index, node] of nodes.entries()) {
    for (const other of nodes.slice(index + 1)) expect(apart(node, other), `${node.name} and ${other.name}`).toBe(true);
  }
}

const saved = () => new Promise((resolve) => setTimeout(resolve));

// Node 1 is a rack with node 2 in it. Nodes 3 and 4 are beside it, and 5 is apart.
const SCENE: Operation[] = [
  addNode(1, { name: "Rack", x: 800, y: 0 }),
  addNode(2, { name: "Switch", parentId: id(1), x: 0, y: 0 }),
  addNode(3, { name: "Web", x: 0, y: 0 }),
  addNode(4, { name: "Database", x: 240, y: 112 }),
  addNode(5, { name: "Backup", x: 0, y: 400 }),
  addEdge(10, 3, 4),
  addEdge(11, 3, 5),
  addEdge(12, 3, 3),
];

describe("moving nodes into another layer", () => {
  it("keeps their arrangement and every connection, in free space on the grid", () => {
    const { store, now } = open(...SCENE);

    moveInto(store, [id(3), id(4)], id(1));

    const [web, database] = [at(now(), 3), at(now(), 4)];
    expect([web.parentId, database.parentId]).toEqual([id(1), id(1)]);
    expect([database.x! - web.x!, database.y! - web.y!]).toEqual([240, 112]);
    for (const value of [web.x!, web.y!]) expect(Math.abs(value % 8)).toBe(0);
    expectNoOverlap(now(), id(1));
    expect(now().edges.size).toBe(3);
    expect(store.getState().undoLabel).toBe("Move 2 nodes into Rack");
    store.dispose();
  });

  it("keeps the arrangement of nodes that are off the grid exactly", () => {
    const { store, now } = open(...SCENE, addNode(6, { x: 3, y: 405 }), addNode(7, { x: 254, y: 410 }));

    moveInto(store, [id(6), id(7)], id(1));

    const [one, other] = [at(now(), 6), at(now(), 7)];
    expect([other.x! - one.x!, other.y! - one.y!]).toEqual([251, 5]);
    // The corner of the two is on the grid.
    expect([Math.abs(one.x! % 8), Math.abs(one.y! % 8)]).toEqual([0, 0]);
    store.dispose();
  });

  it("moves to the top, from however deep", () => {
    const { store, now } = open(...SCENE);

    moveInto(store, [id(2)], null);

    expect(at(now(), 2).parentId).toBeNull();
    expectNoOverlap(now(), null);
    expect(store.getState().undoLabel).toBe("Move Switch to the top");
    store.dispose();
  });

  it("finds free space among nodes that have no position, and gives the moved ones theirs", () => {
    const loose = (n: number) => addNode(n, { parentId: id(1), x: null, y: null });
    const { store, now } = open(...SCENE, loose(6), loose(7), addNode(8, { x: null, y: null }));
    const places = new Map<string, { x: number; y: number }>();

    moveInto(store, [id(3), id(8)], id(1), { places });

    const nodes = [...now().nodes.values()].filter(({ parentId }) => parentId === id(1));
    // Where the canvas draws each.
    const drawn = nodes.map((node) => ({ ...node, ...(places.get(node.id) ?? {}), ...(node.x === null ? {} : { x: node.x, y: node.y }) }));
    for (const [index, node] of drawn.entries()) {
      expect(node.x).not.toBeNull();
      for (const other of drawn.slice(index + 1)) expect(apart(node, other), `${node.name} and ${other.name}`).toBe(true);
    }
    expect(at(now(), 8).x).not.toBeNull();
    expect(at(now(), 6).x).toBeNull();
    store.dispose();
  });

  it("does not move what is inside a moved node a second time", () => {
    const { store, now } = open(...SCENE);

    moveInto(store, [id(1), id(2)], id(5));

    expect(at(now(), 1).parentId).toBe(id(5));
    expect(at(now(), 2)).toEqual({ parentId: id(1), x: 0, y: 0 });
    store.dispose();
  });

  it("does nothing for what is there already", () => {
    const { store } = open(...SCENE);

    moveInto(store, [id(2)], id(1));

    expect(store.getState().undoLabel).toBeUndefined();
    store.dispose();
  });

  it("cannot put a node inside itself, and says why", () => {
    const { store, now } = open(...SCENE);
    const refused: string[] = [];

    moveInto(store, [id(1)], id(2), { refused: (message) => refused.push(message) });

    expect(at(now(), 1).parentId).toBeNull();
    expect(refused).toEqual(["A thing cannot be inside itself."]);
    store.dispose();
  });

  it("is one batch, and one undo puts everything back", async () => {
    const { server, store, now } = open(...SCENE);

    moveInto(store, [id(3), id(4)], id(1));
    await saved();
    await store.getState().undo();

    expect(server.log).toHaveLength(2);
    expect(at(now(), 3)).toEqual({ parentId: null, x: 0, y: 0 });
    expect(at(now(), 4)).toEqual({ parentId: null, x: 240, y: 112 });
    store.dispose();
  });

  it("is undone with what another tab has since put in the node still in it", async () => {
    const { server, store, now } = open(...SCENE);
    moveInto(store, [id(3)], id(1));
    await saved();
    server.change({ batchId: randomId(), sessionId: randomId(), summary: "Add", operations: [addNode(9, { parentId: id(3) })] });
    await store.getState().refresh();

    expect(await store.getState().undo()).toEqual([]);

    expect(at(now(), 3)).toEqual({ parentId: null, x: 0, y: 0 });
    expect(at(now(), 9).parentId).toBe(id(3));
    store.dispose();
  });
});

describe("duplicating nodes", () => {
  // The rack holds the switch, which holds a port, connected to the switch and to itself.
  const NESTED: Operation[] = [
    ...SCENE,
    addNode(6, { name: "Port", parentId: id(2), x: null, y: null }),
    addEdge(13, 6, 2),
    addEdge(14, 6, 6),
    addEdge(15, 6, 3),
    addEdge(16, 1, 3),
  ];

  const added = (before: Graph, after: Graph) => ({
    nodes: [...after.nodes.values()].filter((node) => !before.nodes.has(node.id)),
    edges: [...after.edges.values()].filter((edge) => !before.edges.has(edge.id)),
  });

  it("copies what is inside and the connections among what is copied, and no others", () => {
    const { store, now } = open(...NESTED);
    const before = now();

    const [copy] = duplicate(store, [id(1)])!;

    const { nodes, edges } = added(before, now());
    expect(nodes.map(({ name }) => name).sort()).toEqual(["Port", "Rack", "Switch"]);
    const byName = new Map(nodes.map((node) => [node.name, node]));
    expect(byName.get("Rack")).toMatchObject({ id: copy, parentId: null });
    expect(byName.get("Switch")).toMatchObject({ parentId: copy, x: 0, y: 0 });
    expect(byName.get("Port")).toMatchObject({ parentId: byName.get("Switch")!.id, x: null, y: null });
    expect(edges.map(({ sourceId, targetId }) => [sourceId, targetId]).sort()).toEqual(
      [
        [byName.get("Port")!.id, byName.get("Port")!.id],
        [byName.get("Port")!.id, byName.get("Switch")!.id],
      ].sort(),
    );
    expect(edges.every((edge) => !before.edges.has(edge.id))).toBe(true);
    store.dispose();
  });

  it("copies several in their arrangement, in free space, and selects the copies and the copied connections", () => {
    const { store, now } = open(...SCENE);
    const before = now();
    store.getState().select({ nodes: new Set([id(3), id(4)]), edges: new Set([id(10), id(11), id(12)]) });

    const [web, database] = duplicate(store, [id(3), id(4)])!.map((copy) => now().nodes.get(copy)!);

    expect([database!.x! - web!.x!, database!.y! - web!.y!]).toEqual([240, 112]);
    for (const value of [web!.x!, web!.y!]) expect(Math.abs(value % 8)).toBe(0);
    expectNoOverlap(now(), null);
    const { edges } = added(before, now());
    expect(edges).toHaveLength(2);
    expect(store.getState().selection).toEqual({
      nodes: new Set([web!.id, database!.id]),
      edges: new Set(edges.map((edge) => edge.id)),
    });
    expect(store.getState().undoLabel).toBe("Duplicate 2 nodes");
    store.dispose();
  });

  it("puts a single copy near what it is a copy of", () => {
    const { store, now } = open(...SCENE);

    const [copy] = duplicate(store, [id(5)])!;

    const node = now().nodes.get(copy!)!;
    expect(Math.hypot(node.x! - 0, node.y! - 400)).toBeLessThan(240);
    expectNoOverlap(now(), null);
    store.dispose();
  });

  it("is one batch, and one undo takes every copy away", async () => {
    const { server, store, now } = open(...NESTED);
    const before = now();

    duplicate(store, [id(1), id(3)]);
    await saved();
    expect(server.log).toHaveLength(1);
    await store.getState().undo();

    expect(added(before, now())).toEqual({ nodes: [], edges: [] });
    store.dispose();
  });

  it("refuses more than the server takes at once, saying so and changing nothing", () => {
    const many = Array.from({ length: LIMITS.batch }, (_, n) => addNode(100 + n, { parentId: id(1) }));
    const { server, store, now } = open(addNode(1), ...many);
    const refused: string[] = [];

    expect(duplicate(store, [id(1)], { refused: (message) => refused.push(message) })).toBeUndefined();

    expect(refused).toEqual(["That is too much to change at once. Nothing was changed."]);
    expect(now().nodes.size).toBe(LIMITS.batch + 1);
    expect(server.log).toHaveLength(0);
    expect(store.getState().undoLabel).toBeUndefined();
    store.dispose();
  }, 30_000);

  it("refuses what would be too large a request", () => {
    const heavy = Array.from({ length: 1200 }, (_, n) => addNode(100 + n, { parentId: id(1), description: "d".repeat(10_000) }));
    const big = Array.from({ length: 2400 }, (_, n) => addNode(5000 + n, { parentId: id(1), description: "d".repeat(10_000) }));
    const { store } = open(addNode(1), ...heavy, ...big);
    const refused: string[] = [];

    expect(duplicate(store, [id(1)], { refused: (message) => refused.push(message) })).toBeUndefined();

    expect(refused).toEqual(["That is too much to change at once. Nothing was changed."]);
    store.dispose();
  }, 30_000);
});

describe("swapping the ends of a connection", () => {
  const typed = addEdge(10, 1, 2, { type: "power", name: "feeds", color: "red", pattern: "dotted", properties: { amps: { kind: "number", value: 2 } } });

  function open(...operations: Operation[]) {
    const server = modelServer(graph(...operations));
    const tab = server.client();
    return createEditorStore(server.document(), tab.api, () => {});
  }

  it("turns it round as one change that one undo takes back, and keeps everything else", async () => {
    const store = open(addNode(1), addNode(2), typed);
    const before = store.getState().graph.edges.get(id(10))!;

    expect(swapEnds(store, id(10))).toBeNull();

    const after = store.getState().graph.edges.get(id(10))!;
    expect(after).toEqual({ ...before, sourceId: id(2), targetId: id(1) });
    await store.getState().undo();
    expect(store.getState().graph.edges.get(id(10))).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it("does nothing to one from a node to itself, which has no ends to swap", () => {
    const store = open(addNode(1), addEdge(10, 1, 1));

    expect(swapEnds(store, id(10))).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });
});

describe("keeping an arrangement", () => {
  // Node 3 has no place of its own, and node 4 is inside node 1.
  function open() {
    const server = modelServer(
      graph(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 96 }), addNode(3, { x: null, y: null }), addNode(4, { parentId: id(1) })),
    );
    const store = createEditorStore(server.document(), server.client().api, () => {});
    const at = (n: number) => {
      const { x, y } = store.getState().graph.nodes.get(id(n))!;
      return { x, y };
    };
    return { server, store, at };
  }
  const places = new Map([
    [id(1), { x: 0, y: 0 }],
    [id(2), { x: 320, y: 0 }],
    [id(3), { x: 320, y: 96 }],
    [id(4), { x: 8, y: 8 }],
  ]);

  it("changes only the cards of the layer whose place differs, in one change that one undo takes back", async () => {
    const { server, store, at } = open();

    expect(arrangeNodes(store, null, places)).toBe("arranged");

    expect([at(1), at(2), at(3), at(4)]).toEqual([{ x: 0, y: 0 }, { x: 320, y: 0 }, { x: 320, y: 96 }, { x: 0, y: 0 }]);
    await vi.waitFor(() => expect(server.log).toHaveLength(1));
    expect(server.log[0]!.summary).toBe("Arrange Shop");
    expect(server.log[0]!.operations.map((operation) => operation.op === "updateNode" && operation.id)).toEqual([id(2), id(3)]);

    await store.getState().undo();
    expect([at(2), at(3)]).toEqual([{ x: 0, y: 96 }, { x: null, y: null }]);
    expect(store.getState().canUndo).toBe(false);
    store.dispose();
  });

  it("names the change after the open node inside one", async () => {
    const { server, store } = open();

    expect(arrangeNodes(store, id(1), places)).toBe("arranged");

    await vi.waitFor(() => expect(server.log).toHaveLength(1));
    expect(server.log[0]!.summary).toBe("Arrange Node 1");
    store.dispose();
  });

  it("changes nothing where all the places are the same", () => {
    const { store } = open();

    expect(arrangeNodes(store, null, new Map([[id(1), { x: 0, y: 0 }], [id(2), { x: 0, y: 96 }]]))).toBe("already");
    expect(store.getState().canUndo).toBe(false);
    store.dispose();
  });

  it("says why it was refused", () => {
    const { store, at } = open();

    const refused = arrangeNodes(store, null, new Map([[id(2), { x: Number.NaN, y: 0 }]]));

    expect(refused).toEqual({ refused: expect.any(String) as unknown });
    expect(at(2)).toEqual({ x: 0, y: 96 });
    store.dispose();
  });
});
