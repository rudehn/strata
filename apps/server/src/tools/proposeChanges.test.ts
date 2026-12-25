import { applyBatch, proposalSchema, PROPOSAL_LIMIT } from "@strata/core";
import { ToolError } from "@strata/agent";
import { describe, expect, it } from "vitest";
import { bakery, fullId, graphOf, node, short, workbench } from "./testing.ts";

const propose = (bench: ReturnType<typeof workbench>, ...changes: object[]) =>
  bench.call("propose_changes", { changes });

const refusal = async (promise: Promise<unknown>) => {
  const error: unknown = await promise.then(
    () => new Error("It was not refused."),
    (refused: unknown) => refused,
  );
  expect(error).toBeInstanceOf(ToolError);
  return (error as ToolError).message;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** What accepting the latest proposal would make of the bakery. */
function accepted(bench: ReturnType<typeof workbench>) {
  const proposal = bench.proposal()!;
  expect(proposalSchema.safeParse(proposal).error).toBeUndefined();
  const result = applyBatch(bakery(), proposal.operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const named = (bench: ReturnType<typeof workbench>, name: string) =>
  [...accepted(bench).nodes.values()].find((each) => each.name === name)!;

describe("propose_changes", () => {
  it("adds a node and connects it to one that is there, by its new name, and places it", async () => {
    const bench = workbench();

    const result = await propose(
      bench,
      { do: "add_node", as: "new:backup", inside: short(2), name: "Backup disk", type: "disk" },
      { do: "connect", as: "new:link", from: short(7), to: "new:backup", name: "backs up to" },
    );

    const disk = named(bench, "Backup disk");
    expect(disk.id).toMatch(UUID);
    expect(disk).toMatchObject({ parentId: fullId(2), width: 184, height: 64, y: 48 });
    expect(disk.x).toBeGreaterThan(80 + 184);
    const link = [...accepted(bench).edges.values()].find((each) => each.name === "backs up to")!;
    expect(link).toMatchObject({ sourceId: fullId(7), targetId: disk.id, color: null, pattern: null });

    expect(result.title).toBe("Proposed: 1 node added, 1 connection added");
    expect(result.text.split("\n")).toEqual([
      "Proposed. Nothing is saved until the person accepts it.",
      `new:backup is node ${disk.id.slice(0, 8)} "Backup disk" ("disk") at ${disk.x},48 size 184x64, in "Warehouse" (proposed)`,
      `new:link is connection ${link.id.slice(0, 8)} "backs up to": from node ${short(7)} "Stock server" to node ${disk.id.slice(0, 8)} "Backup disk" (proposed)`,
      "The proposal now has 2 of 500 operations.",
    ]);
    expect(result.links).toEqual([
      { kind: "node", id: disk.id, name: "Backup disk" },
      { kind: "connection", id: link.id, name: "backs up to" },
    ]);
    expect(bench.told).toEqual([{ proposal: bench.proposal(), revision: 1 }]);
  });

  it("refines in a second call what the first added, by its short id", async () => {
    const bench = workbench();
    await propose(bench, { do: "add_node", as: "new:a", inside: null, name: "Oven" });
    const id = named(bench, "Oven").id;

    await propose(bench, {
      do: "change_node",
      node: id.slice(0, 8),
      name: "Big oven",
      description: "For bread.",
      properties: { watts: 3000, gas: false, maker: "Acme", bought: { kind: "date", value: "2026-01-02" } },
    });

    expect(bench.proposal()!.operations).toHaveLength(1);
    expect(named(bench, "Big oven")).toMatchObject({
      id,
      description: "For bread.",
      properties: {
        watts: { kind: "number", value: 3000 },
        gas: { kind: "boolean", value: false },
        maker: { kind: "text", value: "Acme" },
        bought: { kind: "date", value: "2026-01-02" },
      },
    });
  });

  it("changes, moves, connects, recolors and renames the model in one call", async () => {
    const bench = workbench();

    const result = await propose(
      bench,
      { do: "change_node", node: short(4), properties: { ip: null, manual: { kind: "link", value: "https://example.com/2" } } },
      { do: "move_node", node: short(6), inside: short(2) },
      { do: "move_node", node: short(1), x: -40, y: 16 },
      { do: "change_connection", connection: short(102), color: null, pattern: "dashed", to: short(6) },
      { do: "connect", from: short(1), to: short(2), type: "road", color: "red", pattern: "dotted" },
      { do: "change_model", name: "Bread" },
    );

    const after = accepted(bench);
    expect(after.name).toBe("Bread");
    expect(after.nodes.get(fullId(4))!.properties).not.toHaveProperty("ip");
    expect(after.nodes.get(fullId(1))).toMatchObject({ x: -40, y: 16, parentId: null });
    const moved = after.nodes.get(fullId(6))!;
    expect(moved.parentId).toBe(fullId(2));
    // Beside what is there, not on top of the Stock server.
    expect([moved.x, moved.y]).not.toEqual([368, 0]);
    expect(Math.abs(moved.x! - 80) >= 184 || Math.abs(moved.y! - 48) >= 64).toBe(true);
    expect(after.edges.get(fullId(102))).toMatchObject({ color: null, pattern: "dashed", targetId: fullId(6) });
    expect([...after.edges.values()].find((each) => each.type === "road")).toMatchObject({
      color: "red",
      pattern: "dotted",
    });
    expect(result.title).toBe("Proposed: model changed, 2 nodes moved, 1 node changed, 1 connection added, 1 connection changed");
    expect(result.text).toContain(`moved node ${short(6)} "Office PC" ("computer") at ${moved.x},${moved.y} size 184x64, in "Warehouse"`);
    expect(result.text).toContain("new connection is connection ");
  });

  it("keeps the place given to a node that a later change moves to where it already is", async () => {
    const bench = workbench();

    await propose(
      bench,
      { do: "move_node", node: short(4), inside: null, x: 800, y: 800 },
      { do: "move_node", node: short(4), inside: null },
    );

    expect(accepted(bench).nodes.get(fullId(4))).toMatchObject({ parentId: null, x: 800, y: 800 });
  });

  it("removes a container, counting what goes with it", async () => {
    const bench = workbench();

    const result = await propose(bench, { do: "remove_node", node: short(1) });

    expect(result.text).toContain(
      "This call removes 5 nodes and 4 connections, counting what is inside and on the removed nodes.",
    );
    expect(result.title).toBe("Proposed: 5 nodes removed, 4 connections removed");
    expect(accepted(bench).nodes.size).toBe(2);
  });

  it("removes a connection", async () => {
    const bench = workbench();

    await propose(bench, { do: "remove_connection", connection: short(104) });

    expect(accepted(bench).edges.has(fullId(104))).toBe(false);
  });

  it("leaves the proposal as it was when the third of three changes is wrong, and names it", async () => {
    const bench = workbench();
    await propose(bench, { do: "add_node", as: "new:a", inside: null, name: "Oven" });
    const before = bench.proposal();

    const message = await refusal(
      propose(
        bench,
        { do: "change_node", node: short(4), name: "Cash desk" },
        { do: "remove_node", node: short(2) },
        { do: "change_node", node: "ffffffff", name: "x" },
      ),
    );

    expect(message).toBe(
      'Change 3: No node or connection has an id starting "ffffffff". Use an id as search and open_layer show it.',
    );
    expect(bench.told).toHaveLength(1);
    expect((await bench.call("search", { text: "Cash desk" })).text).toBe("0 found");
    expect(bench.proposal()).toBe(before);
  });

  it.each([
    [
      "an unknown new: name",
      [{ do: "connect", from: short(4), to: "new:nothing" }],
      'Change 1: No earlier change of this call has "as": "new:nothing". Give it there, or use an id.',
    ],
    [
      "a new: name given twice",
      [
        { do: "add_node", as: "new:a", inside: null, name: "A" },
        { do: "add_node", as: "new:a", inside: null, name: "B" },
      ],
      'Change 2: "new:a" already names something in this call. Give each its own name.',
    ],
    [
      "a new: name of a connection where a node is needed",
      [
        { do: "connect", as: "new:c", from: short(4), to: short(5) },
        { do: "remove_node", node: "new:c" },
      ],
      'Change 2: "new:c" is a connection, where a node is needed.',
    ],
    [
      "a node put inside itself",
      [{ do: "move_node", node: short(1), inside: short(3) }],
      "Change 1: A node cannot be inside itself or inside something in it. Choose another place.",
    ],
    [
      "what an earlier change removes",
      [
        { do: "remove_node", node: short(1) },
        { do: "change_node", node: short(4), name: "x" },
      ],
      "Change 2: An earlier change of this call removes what this one names.",
    ],
    [
      "a date that is not one",
      [{ do: "change_node", node: short(4), properties: { bought: { kind: "date", value: "2026-02-30" } } }],
      'Change 1: property "bought": Enter a real date as YYYY-MM-DD.',
    ],
    [
      "a link of another kind",
      [{ do: "add_node", as: "new:a", inside: null, name: "A", properties: { l: { kind: "link", value: "file:///x" } } }],
      'Change 1: property "l": Enter a link that starts with http:, https: or mailto:.',
    ],
    [
      "a name that is too long",
      [{ do: "add_node", as: "new:a", inside: null, name: "n".repeat(201) }],
      "Change 1: name: Use at most 200 characters.",
    ],
    [
      "an x without a y",
      [{ do: "move_node", node: short(1), x: 1 }],
      "Change 1: Give both x and y, or neither.",
    ],
    [
      "a move to nowhere",
      [{ do: "move_node", node: short(1) }],
      "Change 1: Say where: inside, or x and y.",
    ],
  ])("refuses %s", async (_, changes, expected) => {
    const bench = workbench();

    expect(await refusal(propose(bench, ...changes))).toBe(expected);
    expect(bench.told).toEqual([]);
  });

  it("holds at most 500 operations, over several calls", async () => {
    const bench = workbench();
    const add = (from: number, count: number) =>
      Array.from({ length: count }, (_, n) => ({
        do: "add_node",
        as: `new:${from + n}`,
        inside: null,
        name: `Loaf ${from + n}`,
      }));

    const first = await propose(bench, ...add(0, PROPOSAL_LIMIT));
    expect(first.text).toContain("The proposal now has 500 of 500 operations.");
    expect(first.text.split("\n").length).toBeLessThanOrEqual(200);
    expect(first.text).toMatch(/\d+ more new or moved things? (is|are) not listed: open_layer and search give their ids\./);

    expect(await refusal(propose(bench, ...add(500, 1)))).toBe(
      "A proposal holds at most 500 operations, and these changes would take it past that. Propose fewer, or ask the person to accept what there is first.",
    );
    expect(bench.told).toHaveLength(1);
  });

  it("keeps to 200 lines with every note that can follow", async () => {
    const bench = workbench();
    const adds = Array.from({ length: 300 }, (_, n) => ({ do: "add_node", as: `new:${n}`, inside: null, name: "A" }));

    const { text } = await propose(bench, ...adds, { do: "remove_node", node: short(1) });

    expect(text.split("\n").length).toBeLessThanOrEqual(200);
    expect(text).toContain("This call removes");
    expect(text).toContain("more new or moved thing");
    expect(text).toContain("The proposal now has");
  });

  it("says that nothing changed when a call changes nothing", async () => {
    const bench = workbench();

    const result = await propose(bench, { do: "change_node", node: short(1), name: "Shop" });

    expect(result).toEqual({
      title: "Proposed no change",
      text: "Nothing changed: it is all as these changes would have it already.\nThere is no open proposal.",
    });
    expect(bench.told).toEqual([]);

    await propose(bench, { do: "change_node", node: short(1), name: "Store" });
    const again = await propose(bench, { do: "change_node", node: short(1), name: "Store" });

    expect(again.text).toContain("The proposal stays as it was, with 1 of 500 operations.");
    expect(bench.told).toHaveLength(1);
  });

  it("says what is full when the record of what a proposal removes is", async () => {
    const shelves = [1, 2].map((n) => node(n, `Shelf ${n}`));
    const loaves = Array.from({ length: 998 }, (_, n) => node(n + 10, "Loaf", { parentId: fullId(n < 499 ? 1 : 2) }));
    const bench = workbench(graphOf([...shelves, node(3, "Oven"), ...loaves]));
    const remove = (ns: number[]) => ns.map((n) => ({ do: "remove_node", node: fullId(n) }));
    for (const shelf of [1, 2]) {
      await propose(bench, ...remove(loaves.slice((shelf - 1) * 499, shelf * 499).map((_, n) => (shelf - 1) * 499 + n + 10)));
      await propose(bench, ...remove([shelf]));
    }

    expect(await refusal(propose(bench, ...remove([3])))).toBe(
      "The proposal would remove more than can be kept track of: at most 1000 removals, counting those inside " +
        "later ones. Ask the person to accept what there is first.",
    );
  });

  it("keeps both of two calls made at once", async () => {
    const bench = workbench();

    await Promise.all([
      propose(bench, { do: "add_node", as: "new:a", inside: null, name: "One" }),
      propose(bench, { do: "add_node", as: "new:a", inside: null, name: "Two" }),
    ]);

    expect(bench.proposal()!.operations).toHaveLength(2);
  });

  it("says when nothing is left of the proposal", async () => {
    const bench = workbench();
    await propose(bench, { do: "change_node", node: short(1), name: "Store" });

    const result = await propose(bench, { do: "change_node", node: short(1), name: "Shop" });

    expect(result.text).toContain("Nothing is left of the proposal.");
    expect(bench.proposal()).toBeNull();
    expect(bench.told.at(-1)).toEqual({ proposal: null, revision: 1 });
  });

  it("will not add to a proposal that no longer fits", async () => {
    const bench = workbench();
    await propose(bench, { do: "change_node", node: short(7), name: "Vault" });
    bench.change(graphOf([node(1, "Shop")]));

    expect(await refusal(propose(bench, { do: "add_node", as: "new:a", inside: null, name: "A" }))).toBe(
      "The open proposal no longer fits the model: Something it changes has been deleted. Call clear_proposal, then propose again.",
    );
  });

  it("takes no operation that the editor does not have", () => {
    const tool = workbench().tools.find((each) => each.name === "propose_changes")!;

    expect(tool.input.safeParse({ changes: [{ do: "save" }] }).success).toBe(false);
    expect(tool.input.safeParse({ changes: [] }).success).toBe(false);
  });
});

describe("clear_proposal", () => {
  it("empties the open proposal", async () => {
    const bench = workbench();
    await propose(bench, { do: "remove_node", node: short(1) });

    const result = await bench.call("clear_proposal");

    expect(result).toEqual({ title: "Cleared the proposal", text: "The proposal is empty now." });
    expect(bench.told.at(-1)).toEqual({ proposal: null, revision: 1 });
    expect((await bench.call("describe_model")).text).toContain("7 nodes, 4 connections");
  });

  it("says when there is none", async () => {
    const bench = workbench();

    expect((await bench.call("clear_proposal")).text).toBe("There is no open proposal.");
    expect(bench.told).toEqual([]);
  });
});
