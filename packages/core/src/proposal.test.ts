import { describe, expect, it } from "vitest";
import { addEdge, addNode, applied, edge, id, node, quickest } from "./testFixtures.ts";
import { BASELINE_LIMITS, batchSchema, EDGE_FIELDS, emptyGraph, extendProposal, isMade, MODEL_FIELDS, NODE_FIELDS, PROPOSAL_LIMIT, proposalSchema, proposalSummary, standingOf } from "./index.ts";
import type { Graph, Operation, Proposal } from "./index.ts";

const build = (...operations: Operation[]): Graph => applied(emptyGraph("Shop"), operations).graph;
const changed = (graph: Graph, ...operations: Operation[]) => applied(graph, operations).graph;

function propose(graph: Graph, operations: Operation[], on: Proposal | null = null) {
  const result = extendProposal(graph, on, operations);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result;
}

/** A proposal that the test expects to have something in it. */
function proposal(graph: Graph, operations: Operation[], on: Proposal | null = null): Proposal {
  const made = propose(graph, operations, on).proposal;
  if (!made) throw new Error("nothing is proposed");
  return made;
}

const set = (n: number, fields: Extract<Operation, { op: "updateNode" }>["set"]): Operation => ({
  op: "updateNode",
  id: id(n),
  set: fields,
});
const remove = (n: number): Operation => ({ op: "removeNode", id: id(n) });

// A rack holding a disk, which is connected to a server outside it.
const shop = build(
  addNode(1, { name: "Rack" }),
  addNode(2, { name: "Disk", parentId: id(1) }),
  addNode(3, { name: "Server" }),
  addEdge(11, 2, 3, { name: "backs up to" }),
);

describe("extendProposal", () => {
  it("leaves the graph it was given alone, and returns the one with the proposal", () => {
    const written = () => JSON.stringify([[...shop.nodes], [...shop.edges]]);
    const before = written();
    const result = propose(shop, [set(2, { name: "Vault" })]);
    expect(written()).toBe(before);
    expect(result.graph.nodes.get(id(2))!.name).toBe("Vault");
    expect(result.proposal).toEqual({
      operations: [set(2, { name: "Vault" })],
      baseline: { fields: { [`node:${id(2)}:name`]: "Disk" }, removed: {} },
    });
  });

  it("folds a later change into what it already adds", () => {
    const made = proposal(shop, [addNode(4, { name: "Backup" })]);
    expect(proposal(shop, [set(4, { name: "Vault" })], made).operations).toEqual([addNode(4, { name: "Vault" })]);
  });

  it("is nothing once what it added is removed again", () => {
    const made = proposal(shop, [addNode(4)]);
    const result = propose(shop, [remove(4)], made);
    expect(result.proposal).toBeNull();
    expect(result.graph).toEqual(shop);
  });

  it("is nothing once what it set is set back", () => {
    const made = proposal(shop, [set(2, { name: "Vault" })]);
    expect(propose(shop, [set(2, { name: "Disk" })], made).proposal).toBeNull();
  });

  it("refuses an operation that does not apply, saying which", () => {
    const result = extendProposal(shop, null, [set(2, { name: "Vault" }), remove(9)]);
    expect(result).toMatchObject({ ok: false, error: { index: 1, code: "not-found" } });
  });

  it("numbers a refused operation by its place among the new ones", () => {
    const made = proposal(shop, [addNode(4), addNode(5)]);
    const result = extendProposal(shop, made, [remove(9)]);
    expect(result).toMatchObject({
      ok: false,
      error: { index: 0, message: `Operation 0 (removeNode): node ${id(9)} does not exist.` },
    });
  });

  it("holds at most 500 operations", () => {
    const many = Array.from({ length: PROPOSAL_LIMIT }, (_, i) => addNode(100 + i));
    const full = proposal(shop, many);
    expect(full.operations).toHaveLength(500);
    expect(extendProposal(shop, full, [addNode(4)])).toEqual({ ok: false, error: { code: "too-many", of: "operations" } });
  });
});

describe("standingOf", () => {
  it("fits after a change that it has nothing to do with", () => {
    const made = proposal(shop, [set(2, { name: "Vault" }), remove(3)]);
    const current = changed(shop, set(1, { name: "Cabinet" }), addNode(4));
    expect(standingOf(current, made)).toMatchObject({ state: "fits" });
  });

  it("says which field someone changed since, also after it was extended", () => {
    const made = proposal(shop, [set(2, { name: "Vault" })]);
    const current = changed(shop, set(2, { name: "Tape" }));
    const extendedLater = proposal(current, [addNode(4)], made);
    const changes = [{ kind: "node", id: id(2), name: "Tape", field: "name" }];
    expect(standingOf(current, made)).toMatchObject({ state: "changed", changes });
    expect(standingOf(current, extendedLater)).toMatchObject({ state: "changed", changes });
    // Accepting anyway puts the proposed name there.
    const standing = standingOf(current, extendedLater);
    expect(standing.state === "changed" && standing.graph.nodes.get(id(2))!.name).toBe("Vault");
  });

  it("names a property, a connection's field and the model's", () => {
    const made = proposal(shop, [
      { op: "updateNode", id: id(2), properties: { size: { kind: "number", value: 2 } } },
      { op: "updateEdge", id: id(11), set: { name: "copies to" } },
      { op: "updateModel", set: { description: "Notes" } },
    ]);
    const current = changed(
      shop,
      { op: "updateNode", id: id(2), properties: { size: { kind: "number", value: 4 } } },
      { op: "updateEdge", id: id(11), set: { name: "mirrors" } },
      { op: "updateModel", set: { description: "Other notes" } },
    );
    expect(standingOf(current, made)).toMatchObject({
      state: "changed",
      changes: [
        { kind: "model", id: "", name: "Shop", field: "description" },
        { kind: "node", id: id(2), name: "Disk", field: "properties.size" },
        { kind: "edge", id: id(11), name: "mirrors", field: "name" },
      ],
    });
  });

  it.each<[string, Operation]>([
    ["a node added inside it", addNode(4, { parentId: id(2) })],
    ["a node inside it renamed", set(2, { name: "Tape" })],
    ["a property inside it changed", { op: "updateNode", id: id(2), properties: { a: { kind: "text", value: "b" } } }],
    ["a connection added to what is in it", { op: "addEdge", edge: edge(12, 3, 2) }],
    ["a connection on what is in it renamed", { op: "updateEdge", id: id(11), set: { name: "mirrors" } }],
    ["the node itself renamed", set(1, { name: "Cabinet" })],
  ])("says that what it removes has changed for %s", (_, since) => {
    const made = proposal(shop, [remove(1)]);
    const current = changed(shop, since);
    expect(standingOf(current, made)).toMatchObject({ state: "changed", changes: [{ kind: "node", id: id(1) }] });
  });

  // The proposal moves one end of the connection elsewhere, and someone else then puts its other end on what goes.
  it("says changed when a connection it re-points would now go with what it removes", () => {
    const graph = changed(shop, addNode(4), addNode(5));
    const made = proposal(graph, [{ op: "updateEdge", id: id(11), set: { targetId: id(4) } }, remove(5)]);
    const current = changed(graph, { op: "updateEdge", id: id(11), set: { sourceId: id(5) } });
    expect(standingOf(current, made)).toMatchObject({ state: "changed", changes: [{ kind: "node", id: id(5) }] });
  });

  it("says that a connection it removes has changed", () => {
    const made = proposal(shop, [{ op: "removeEdge", id: id(11) }]);
    const current = changed(shop, { op: "updateEdge", id: id(11), set: { name: "mirrors" } });
    expect(standingOf(current, made)).toMatchObject({
      state: "changed",
      changes: [{ kind: "edge", id: id(11), name: "mirrors" }],
    });
  });

  it("still knows of a change to what was removed once a container of it is removed too", () => {
    const made = proposal(shop, [remove(2)]);
    const current = changed(shop, set(2, { name: "Tape" }));
    const extendedLater = proposal(current, [remove(1)], made);
    expect(extendedLater.operations).toEqual([remove(1)]);
    expect(standingOf(current, extendedLater)).toMatchObject({
      state: "changed",
      changes: [{ kind: "node", id: id(2) }],
    });
  });

  it.each([
    ["the node", 2],
    ["its container", 1],
  ])("still says that a field it set has changed once %s is removed too", (_, removed) => {
    const made = proposal(shop, [set(2, { name: "Vault" })]);
    const current = changed(shop, set(2, { name: "Tape" }));
    const extendedLater = proposal(current, [remove(removed)], made);
    expect(standingOf(current, extendedLater)).toMatchObject({
      state: "changed",
      changes: [{ kind: "node", id: id(2), name: "Tape", field: "name" }],
    });
  });

  it("says changed, not broken, when one node it removes has been moved into another", () => {
    const made = proposal(shop, [remove(1), remove(3)]);
    const current = changed(shop, set(3, { parentId: id(1) }));
    const standing = standingOf(current, made);
    expect(standing).toMatchObject({ state: "changed" });
    expect(standing.state === "changed" && [...standing.graph.nodes]).toEqual([]);
    // What accepting applies.
    expect(standing.state === "changed" && applied(current, standing.operations).graph).toEqual(
      standing.state === "changed" && standing.graph,
    );
    // And it can still be added to.
    expect(proposal(current, [addNode(4)], made).operations.map(({ op }) => op)).toEqual(["addNode", "removeNode"]);
  });

  it("does not count what was moved out of a node before it is removed as going with it", () => {
    const made = proposal(shop, [set(2, { parentId: null }), remove(1)]);
    const current = changed(shop, set(2, { name: "Tape" }), addNode(4, { parentId: id(2) }));
    expect(standingOf(current, made)).toMatchObject({ state: "fits" });
  });

  // The disk is then no longer among what goes with the rack, though it was when the rack's removal was proposed.
  it("still fits when what went with a removal is added again elsewhere", () => {
    const made = proposal(shop, [remove(1)]);
    const extendedLater = proposal(shop, [addNode(2)], made);
    expect(standingOf(shop, extendedLater)).toMatchObject({ state: "fits" });
  });

  // A database and a browser list records and properties in their own orders.
  it("fits whatever order the graph lists things in", () => {
    const properties = { a: { kind: "text", value: "1" }, b: { kind: "number", value: 2 } } as const;
    const graph = changed(shop, { op: "updateNode", id: id(2), properties }, addNode(4, { parentId: id(1) }));
    const made = proposal(graph, [remove(1)]);
    const reversed = <T>(map: ReadonlyMap<string, T>) => new Map([...map].reverse());
    const disk = graph.nodes.get(id(2))!;
    const nodes = new Map(graph.nodes).set(id(2), {
      ...disk,
      properties: Object.fromEntries(Object.entries(disk.properties).reverse()),
    });
    const current = { ...graph, nodes: reversed(nodes), edges: reversed(graph.edges) };
    expect(standingOf(current, made)).toMatchObject({ state: "fits" });
  });

  it("survives being sent as text", () => {
    const made = proposal(shop, [set(2, { name: "Vault" }), remove(3)]);
    const sent = proposalSchema.parse(JSON.parse(JSON.stringify(made)));
    expect(standingOf(shop, sent)).toMatchObject({ state: "fits" });
  });

  it.each<[string, Operation[], Operation, string]>([
    ["the node it adds to", [addNode(4, { parentId: id(1) })], remove(1), "A node it adds to has been deleted."],
    ["a node it connects", [{ op: "addEdge", edge: edge(12, 1, 3) }], remove(3), "A node it connects has been deleted."],
    ["what it changes", [set(2, { name: "Vault" })], remove(2), "Something it changes has been deleted."],
    ["where it moves to", [set(3, { parentId: id(1) })], remove(1), "A node it moves something into has been deleted."],
    ["what it removes", [remove(3)], remove(3), "Something it removes has already been deleted."],
    [
      "room to move to",
      [set(3, { parentId: id(1) })],
      set(1, { parentId: id(3) }),
      "A node it moves would end up inside itself.",
    ],
  ])("is broken without %s", (_, operations, since, reason) => {
    const made = proposal(shop, operations);
    expect(standingOf(changed(shop, since), made)).toEqual({ state: "broken", reason });
  });
});

describe("a proposal as a browser sends it", () => {
  const renamed = proposal(shop, [set(2, { name: "Vault" })]);
  const removal = proposal(shop, [remove(1)]);
  const sent = (made: Proposal, baseline: Partial<Proposal["baseline"]>) => ({
    ...made,
    baseline: { fields: { ...made.baseline.fields, ...baseline.fields }, removed: { ...made.baseline.removed, ...baseline.removed } },
  });
  const refused = (value: unknown) => expect(proposalSchema.safeParse(value).success).toBe(false);

  it.each([
    "junk",
    `node:${id(2)}`,
    `node:${id(2)}:id`,
    `node:${id(2)}:sourceId`,
    `node:${id(2)}:properties.`,
    `edge:${id(11)}:x`,
    `model:${id(2)}:name`,
    "model::type",
    `other:${id(2)}:name`,
    "node:2:name",
  ])("is refused with the field key %s", (key) => {
    refused(sent(renamed, { fields: { [key]: "x" } }));
  });

  it.each(["junk", "model:", `other:${id(11)}`, `node:${id(1)}:0`, `edge:${id(11)}:`])(
    "is refused with the removed key %s",
    (key) => {
      refused(sent(removal, { removed: { [key]: "x" } }));
    },
  );

  it("is accepted with a key for every field there is", () => {
    const fields = Object.fromEntries(
      [
        ...NODE_FIELDS.filter((field) => field !== "id").map((field) => `node:${id(2)}:${field}`),
        ...EDGE_FIELDS.filter((field) => field !== "id").map((field) => `edge:${id(11)}:${field}`),
        ...MODEL_FIELDS.map((field) => `model::${field}`),
      ].map((key) => [key, "x"]),
    );
    expect(proposalSchema.safeParse(sent(renamed, { fields })).success).toBe(true);
  });

  it("is accepted with every kind of key", () => {
    const made = proposal(shop, [
      { op: "updateNode", id: id(2), set: { parentId: null }, properties: { "a:b.c\n": { kind: "number", value: 1 } } },
      { op: "updateEdge", id: id(11), set: { name: "mirrors" } },
      { op: "updateModel", set: { description: "Notes" } },
      remove(1),
    ]);
    expect(proposalSchema.parse(made)).toEqual(made);
  });

  it("takes as what a field held only what a field can hold", () => {
    const key = `node:${id(2)}:name`;
    const deep: unknown = JSON.parse(`${"[".repeat(20_000)}${"]".repeat(20_000)}`);
    for (const value of [deep, true, [], {}, { kind: "text" }, { kind: "text", value: "x", more: 1 }]) {
      refused(sent(renamed, { fields: { [key]: value } }));
    }
    for (const value of ["", 0, null, { kind: "boolean", value: false }, { kind: "date", value: "2026-01-02" }]) {
      expect(proposalSchema.safeParse(sent(renamed, { fields: { [key]: value } })).success).toBe(true);
    }
  });

  it("names the first that is wrong, and nothing after it", () => {
    const operations = [remove(1), 0, 0];
    const fields = { junk: 1, more: 2 };
    for (const [wrong, path] of [
      [{ ...renamed, operations }, ["operations", 1]],
      [sent(renamed, { fields }), ["baseline", "fields", "junk"]],
      [{ ...renamed, operations: Array(PROPOSAL_LIMIT + 1).fill(0) }, ["operations"]],
    ] as const) {
      const result = proposalSchema.safeParse(wrong);
      expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
    }
  });

  it("has a batch and a node's properties name the first that is wrong, and nothing after it", () => {
    const properties = { a: 0, b: 0 };
    for (const [wrong, path] of [
      [[0, 0], [0]],
      [[{ ...addNode(1), node: { ...node(1), properties } }], [0, "node", "properties", "a"]],
    ] as const) {
      expect(batchSchema.safeParse(wrong).error?.issues.map((issue) => issue.path)).toEqual([path]);
    }
  });

  it("is refused without the baseline of a field it sets, or of what it removes", () => {
    const unconnected = proposal(shop, [{ op: "removeEdge", id: id(11) }]);
    for (const made of [renamed, removal, unconnected]) refused({ ...made, baseline: { fields: {}, removed: {} } });
  });

  it("is refused with more keys than any proposal has", () => {
    const many = (count: number, key: (n: number) => string) =>
      Object.fromEntries(Array.from({ length: count }, (_, n) => [key(n), "x"]));
    refused(sent(removal, { removed: many(BASELINE_LIMITS.removed, (n) => `node:${id(100 + n)}`) }));
    refused(sent(renamed, { fields: many(BASELINE_LIMITS.fields, (n) => `node:${id(100 + n)}:name`) }));
  });

  it("says nothing of what is in no graph", () => {
    const made = sent(removal, {
      fields: { [`node:${id(9)}:name`]: "x", [`edge:${id(19)}:name`]: "x" },
      removed: { [`node:${id(9)}`]: "x", [`edge:${id(19)}`]: "x" },
    });
    expect(standingOf(shop, proposalSchema.parse(made))).toMatchObject({ state: "fits" });
  });

  it("is not extended into a baseline larger than it may be", () => {
    // Two racks with 999 nodes between them, each removed one by one before the rack is, which keeps what was known.
    const inRack = Array.from({ length: 999 }, (_, n) => addNode(100 + n, { parentId: id(n < 500 ? 1 : 3) }));
    const graph = changed(shop, ...inRack);
    const each = (from: number, count: number) => Array.from({ length: count }, (_, n) => remove(from + n));
    let made = proposal(graph, each(100, 500));
    made = proposal(graph, [remove(1)], made);
    made = proposal(graph, each(600, 499), made);
    expect(Object.keys(made.baseline.removed)).toHaveLength(BASELINE_LIMITS.removed);
    expect(proposalSchema.parse(made)).toEqual(made);

    expect(extendProposal(graph, made, [remove(3)])).toEqual({ ok: false, error: { code: "too-many", of: "record" } });
  });
});

describe("proposalSummary", () => {
  it("counts what is added, changed, moved and removed in each layer, with all that is inside", () => {
    const graph = changed(shop, addNode(5, { name: "Shelf" }), addNode(6, { parentId: id(5) }));
    const { graph: after } = propose(graph, [
      addNode(4, { parentId: id(1) }),
      set(2, { name: "Vault", x: 8 }),
      set(3, { parentId: id(1) }),
      addEdge(12, 2, 4),
      { op: "updateEdge", id: id(11), set: { name: "mirrors" } },
      remove(5),
    ]);
    const none = { added: 0, changed: 0, moved: 0, removed: 0 };
    expect(proposalSummary(graph, after)).toEqual([
      { layer: id(1), nodes: { added: 1, changed: 1, moved: 2, removed: 0 }, edges: { ...none, added: 1, changed: 1 } },
      { layer: null, nodes: { ...none, removed: 1 }, edges: none },
      { layer: id(5), nodes: { ...none, removed: 1 }, edges: none },
    ]);
  });

  it("counts a connection that goes with its node in the layer of its source", () => {
    const { graph: after } = propose(shop, [remove(3)]);
    expect(proposalSummary(shop, after)).toMatchObject([
      { layer: null, nodes: { removed: 1 }, edges: { removed: 0 } },
      { layer: id(1), nodes: { removed: 0 }, edges: { removed: 1 } },
    ]);
  });
});

describe("a proposal for a large model", () => {
  // 100 containers of 99 nodes, with two connections for each node.
  const operations: Operation[] = [];
  for (let c = 0; c < 100; c++) {
    operations.push(addNode(c * 100));
    for (let i = 1; i < 100; i++) operations.push(addNode(c * 100 + i, { parentId: id(c * 100) }));
  }
  for (let e = 0; e < 20_000; e++) operations.push(addEdge(20_000 + e, e % 10_000, (e * 7 + 1) % 10_000));
  const large = build(...operations);

  it("is extended and judged within 200 ms", { timeout: 20_000 }, () => {
    const many = Array.from({ length: 400 }, (_, i) => set(101 + (i % 90) + Math.floor(i / 90) * 100, { name: "New" }));
    const first = proposal(large, [...many, remove(5000), remove(6000), node4()]);

    expect(quickest(() => proposal(large, [remove(7000)], first))).toBeLessThan(200);
    expect(quickest(() => standingOf(large, first))).toBeLessThan(200);
    expect(standingOf(large, first).state).toBe("fits");
  });

  it("is extended and judged within 200 ms when it removes most of the model", { timeout: 20_000 }, () => {
    const first = proposal(large, Array.from({ length: 90 }, (_, c) => remove(c * 100)));

    expect(quickest(() => proposal(large, [remove(9000)], first))).toBeLessThan(200);
    expect(quickest(() => standingOf(large, first))).toBeLessThan(200);
    expect(standingOf(large, first).state).toBe("fits");
  });

  // 1,000 nodes each inside the one before, with 9,000 in the innermost: each removal has nearly all the others in it.
  it("is judged within 200 ms with 1,000 removals each inside the next", { timeout: 20_000 }, () => {
    const chain = Array.from({ length: 1000 }, (_, i) => addNode(i + 1, { parentId: i === 0 ? null : id(i) }));
    const inside = Array.from({ length: 9000 }, (_, i) => addNode(1001 + i, { parentId: id(1000) }));
    const edges = Array.from({ length: 20_000 }, (_, i) => addEdge(20_000 + i, (i % 10_000) + 1, ((i * 7) % 10_000) + 1));
    const deep = build(...chain, ...inside, ...edges);
    const removed = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`node:${id(i + 1)}`, "other"]));
    const sent = proposalSchema.parse({ operations: [remove(1)], baseline: { fields: {}, removed } });

    expect(quickest(() => standingOf(deep, sent))).toBeLessThan(200);
    const standing = standingOf(deep, sent);
    expect(standing.state === "changed" && standing.changes).toHaveLength(1000);
  });

  function node4(): Operation {
    return { op: "addNode", node: node(50_000) };
  }
});

describe("isMade", () => {
  const made = proposal(shop, [
    addNode(4, { name: "Backup", properties: { size: { kind: "number", value: 2 } } }),
    { op: "addEdge", edge: edge(12, 3, 4) },
    { op: "updateNode", id: id(2), set: { name: "Vault" }, properties: { size: { kind: "number", value: 4 } } },
    { op: "updateEdge", id: id(11), set: { name: "copies to" } },
    { op: "updateModel", set: { description: "Notes" } },
  ]);

  it("is not so while any of it is still to be done", () => {
    expect(isMade(shop, made)).toBe(false);
    for (const operation of made.operations) {
      const without = made.operations.filter((each) => each !== operation && each.op !== "addEdge");
      expect(isMade(changed(shop, ...without), made)).toBe(false);
    }
  });

  it("is so once all of it is in the graph, whatever else has changed", () => {
    const current = changed(shop, ...made.operations);
    expect(isMade(current, made)).toBe(true);
    expect(isMade(changed(current, addNode(9)), made)).toBe(true);
  });

  it("is not so once something it set is something else", () => {
    const current = changed(shop, ...made.operations, set(4, { name: "Tape" }));
    expect(isMade(current, made)).toBe(false);
  });

  it("is so for a removal once the thing is gone", () => {
    const gone = proposal(shop, [remove(1), remove(3)]);
    expect(isMade(shop, gone)).toBe(false);
    expect(isMade(changed(shop, remove(1)), gone)).toBe(false);
    expect(isMade(changed(shop, remove(1), remove(3)), gone)).toBe(true);
  });

  it("counts a property that is taken away as made once it is absent", () => {
    const graph = changed(shop, { op: "updateNode", id: id(2), properties: { size: { kind: "number", value: 1 } } });
    const taken = proposal(graph, [{ op: "updateNode", id: id(2), properties: { size: null } }]);
    expect(isMade(graph, taken)).toBe(false);
    expect(isMade(shop, taken)).toBe(true);
  });
});
