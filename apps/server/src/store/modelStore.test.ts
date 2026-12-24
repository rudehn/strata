import { applyBatch, emptyGraph } from "@strata/core";
import type { ModelDocument, Operation, Properties } from "@strata/core";
import { addEdge, addNode, applied, edge, id, node } from "@strata/core/testFixtures";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../db/migrate.ts";
import type { Database } from "../db/schema.ts";
import { ModelStore } from "./modelStore.ts";
import { request, useStore } from "./testStore.ts";

const test = useStore();
const { create, change, read, graphOf, history } = test;
let db: Kysely<Database>;
let store: ModelStore;

beforeEach(() => {
  ({ db, store } = test);
});

const DAY = 24 * 60 * 60 * 1000;

/** Ends the connections that are waiting for a lock. */
const terminateWaiting = () =>
  sql`select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`.execute(db);

const properties: Properties = {
  owner: { kind: "text", value: "Ada 👩‍💻 \"quoted\" \\ <b>" },
  replicas: { kind: "number", value: 0.1 + 0.2 },
  public: { kind: "boolean", value: false },
  since: { kind: "date", value: "2024-02-29" },
  docs: { kind: "link", value: "https://example.com/a?b=1&c=2" },
  constructor: { kind: "text" as const, value: "" },
};

describe("change", () => {
  it("writes a batch that reads back as the graph core produced", async () => {
    const model = await create();
    const first: Operation[] = [
      addNode(1, { name: "Shop 🛒", type: "system", properties, x: null, y: null }),
      addNode(2, { parentId: id(1), x: -12.5, y: 1 / 3, width: 200.25, description: "line\none" }),
      addNode(3),
      addEdge(4, 2, 3),
      { op: "addEdge", edge: edge(5, 3, 3, { properties, name: "✨" }) },
    ];
    const second: Operation[] = [
      { op: "updateModel", set: { name: "Store 🏬", description: "Everything" } },
      { op: "updateNode", id: id(2), set: { parentId: null, name: "API" }, properties: { a: properties.since! } },
      { op: "updateNode", id: id(1), properties: { owner: null } },
      { op: "updateEdge", id: id(4), set: { targetId: id(1), type: "calls" }, properties },
      { op: "removeEdge", id: id(5) },
      { op: "removeNode", id: id(3) },
    ];

    expect(await change(model, first)).toMatchObject({ status: "applied", revision: 1 });
    const added = applied(emptyGraph("Shop"), first).graph;
    expect(await graphOf(model)).toEqual(added);

    const result = await change(model, second, { summary: "Rename" });
    const { graph, effects } = applied(added, second);
    expect(result).toEqual({ status: "applied", revision: 2, effects });
    expect(await graphOf(model)).toEqual(graph);

    const changes = await history(model);
    expect(changes[1]).toMatchObject({ author: "You", session_id: "session-1", summary: "Rename" });
    expect(changes[1]?.operations).toEqual(second);
    expect(changes[1]?.effects).toEqual(effects);
    expect(await store.list()).toEqual([
      expect.objectContaining({ name: "Store 🏬", revision: 2, nodeCount: 2, edgeCount: 1 }),
    ]);
  });

  it("writes nothing when an operation fails", async () => {
    const model = await create();
    const before = await store.list();

    const result = await change(model, [addNode(1), { op: "removeNode", id: id(2) }]);

    const operations: Operation[] = [addNode(1), { op: "removeNode", id: id(2) }];
    const expected = applyBatch(emptyGraph("Shop"), operations);
    expect(result).toEqual({ status: "invalid", error: expected.ok ? null : expected.error });
    expect((await read(model)).nodes).toEqual([]);
    expect(await history(model)).toEqual([]);
    expect(await store.list()).toEqual(before);
  });

  it("applies a repeated batch once, even when its expected revision is now old", async () => {
    const model = await create();
    const sent = request([addNode(1)], { expectedRevision: 0 });

    expect(await store.change(model, sent)).toMatchObject({ status: "applied", revision: 1 });
    await change(model, [addNode(2)]);

    expect(await store.change(model, sent)).toMatchObject({ status: "applied", revision: 1 });
    expect((await read(model)).revision).toBe(2);
    expect(await history(model)).toHaveLength(2);
  });

  it("answers a repeated batch with what it did the first time, however the model has changed since", async () => {
    const model = await create();
    await change(model, [addNode(1), addNode(2), addEdge(3, 1, 2)]);
    const sent = request([{ op: "removeNode", id: id(1) }]);
    const first = await store.change(model, sent);
    await change(model, [{ op: "updateNode", id: id(2), set: { name: "Later" } }]);

    const repeated = await store.change(model, sent);

    expect(first).toMatchObject({
      revision: 2,
      effects: [
        { entity: "edge", id: id(3), after: null },
        { entity: "node", id: id(1), after: null },
      ],
    });
    expect(repeated).toEqual(first);
  });

  it("applies a batch once when it arrives twice at the same time", async () => {
    const model = await create();
    const sent = request([addNode(1)]);

    const results = await Promise.all([store.change(model, sent), store.change(model, sent)]);

    const { effects } = applied(emptyGraph("Shop"), sent.operations);
    expect(results).toEqual([
      { status: "applied", revision: 1, effects },
      { status: "applied", revision: 1, effects },
    ]);
  });

  it("records a batch that changes nothing, so that retrying it stays simple", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    const sent = request([{ op: "updateNode", id: id(1), set: { name: "Node 1" } }]);

    expect(await store.change(model, sent)).toMatchObject({ status: "applied", revision: 2 });
    expect(await store.change(model, sent)).toMatchObject({ status: "applied", revision: 2 });
    expect((await history(model))[1]?.effects).toEqual([]);
  });

  it("gives twenty changes at once the revisions 1 to 20, and loses none", async () => {
    const model = await create();

    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => change(model, [addNode(n + 1)])));

    const revisions = results.map((result) => (result.status === "applied" ? result.revision : 0));
    expect(revisions.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, n) => n + 1));
    expect((await read(model)).nodes).toHaveLength(20);
    expect((await read(model)).revision).toBe(20);
  });

  it("dates a change by when it was written, not by when its transaction began", async () => {
    const model = await create();
    await change(model, [addNode(1)]);

    const { rows } = await sql<{ later: boolean }>`
      select changes.created_at >= models.updated_at as later
      from changes join models on models.id = changes.model_id
    `.execute(db);
    expect(rows).toEqual([{ later: true }]);
  });

  it("refuses a change that expects an old revision, and writes nothing", async () => {
    const model = await create();
    await change(model, [addNode(1)]);

    expect(await change(model, [addNode(2)], { expectedRevision: 0 })).toEqual({ status: "stale", revision: 1 });
    expect((await read(model)).nodes).toHaveLength(1);
    expect(await history(model)).toHaveLength(1);
    expect(await change(model, [addNode(2)], { expectedRevision: 1 })).toMatchObject({ status: "applied", revision: 2 });
  });

  it("sees what another process has written since it last did", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    await new ModelStore(db).change(model, request([addNode(2)]));

    expect(await change(model, [addEdge(3, 1, 2)])).toMatchObject({ status: "applied", revision: 3 });
  });

  it("forgets a change that the database refused", async () => {
    const model = await create();
    await change(model, [addNode(1)]);

    // Postgres stores no NUL character, so this fails after core has applied the batch.
    await expect(change(model, [addNode(2)], { summary: "\0" })).rejects.toThrow();

    expect(await change(model, [addNode(2)])).toMatchObject({ status: "applied", revision: 2 });
    expect((await read(model)).nodes).toHaveLength(2);
  });

  it("fails a change whose connection is lost, and applies the next", async () => {
    const model = await create();
    const sent = request([addNode(1)]);
    let lost: Promise<void> | undefined;

    // Holding the model's row keeps the change waiting inside its transaction.
    await db.transaction().execute(async (trx) => {
      await trx.selectFrom("models").select("id").where("id", "=", model).forUpdate().execute();
      lost = expect(store.change(model, sent)).rejects.toThrow(/terminat/i);
      await expect.poll(async () => (await terminateWaiting()).rows.length).toBe(1);
    });
    await lost;

    expect(await store.change(model, sent)).toMatchObject({ status: "applied", revision: 1 });
  });

  it("reads a model once for a batch it refuses and the corrected one", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    const fresh = new ModelStore(db);
    await fresh.change(model, request([addNode(1)]));
    // Removed behind the store's back, so only a second reading would miss it.
    await db.deleteFrom("nodes").where("model_id", "=", model).execute();

    expect(await fresh.change(model, request([addNode(1)]))).toMatchObject({ status: "invalid" });
  });

  it.each([["an unknown id", id(999)], ["something that is no id", "nonsense"]])(
    "finds no model for %s",
    async (_, model) => {
      expect(await change(model, [addNode(1)])).toEqual({ status: "not-found" });
      expect(await store.get(model)).toBeNull();
      expect(await store.duplicate(model, "Copy")).toBeNull();
      expect(await store.trash(model)).toBe(false);
      expect(await store.restore(model)).toBe(false);
    },
  );
});

describe("read", () => {
  it("gives the graph and revision, from memory while the model is as it was", async () => {
    const model = await create();
    await change(model, [addNode(1)]);

    const first = await store.read(model);

    expect(first).toEqual({ graph: await graphOf(model), revision: 1 });
    expect((await store.read(model))?.graph).toBe(first?.graph);
  });

  it("sees a change made through another store", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    await store.read(model);

    await new ModelStore(db).change(model, request([addNode(2)]));

    const read = await store.read(model);
    expect(read?.revision).toBe(2);
    expect([...read!.graph.nodes.keys()]).toEqual([id(1), id(2)]);
  });

  it("sees a restored backup that has the same revision, and so does a change", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    await store.read(model);

    // What restoring a backup leaves behind: the same revision, other contents, and another time.
    await db.deleteFrom("nodes").where("model_id", "=", model).execute();
    await db.updateTable("models").set({ updated_at: new Date("2026-01-01") }).where("id", "=", model).execute();

    expect((await store.read(model))?.graph.nodes.size).toBe(0);
    await db.updateTable("models").set({ updated_at: new Date("2026-01-02") }).where("id", "=", model).execute();
    expect(await change(model, [addNode(1)])).toMatchObject({ status: "applied", revision: 2 });
  });

  /** The database, counting how often connections are read, and holding back the answer to the first until let go. */
  function watched() {
    const queries = new WeakMap<object, string>();
    const gate = Promise.withResolvers<void>();
    const count = { edges: 0, models: 0 };
    const seen = db.withPlugin({
      transformQuery({ node, queryId }) {
        queries.set(queryId, JSON.stringify(node));
        return node;
      },
      async transformResult({ result, queryId }) {
        const query = queries.get(queryId)!;
        if (!query.includes('"SelectQueryNode"')) return result;
        if (query.includes('"name":"models"')) count.models += 1;
        else if (query.includes('"name":"edges"') && ++count.edges === 1) await gate.promise;
        return result;
      },
    });
    return { store: new ModelStore(seen), count, release: () => gate.resolve() };
  }

  it("reads a graph once for calls made while it is being read", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    const slow = watched();

    const first = slow.store.read(model);
    await expect.poll(() => slow.count.edges).toBe(1);
    const second = slow.store.read(model);
    await expect.poll(() => slow.count.models).toBe(2);
    slow.release();

    expect((await second)?.graph).toBe((await first)?.graph);
    expect(slow.count.edges).toBe(1);
  });

  it("keeps the newer graph when a read that began before a change ends after it", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    const slow = watched();

    const older = slow.store.read(model);
    await expect.poll(() => slow.count.edges).toBe(1);
    await slow.store.change(model, request([addNode(2)]));
    slow.release();
    expect((await older)?.revision).toBe(1);
    const read = slow.count.edges;

    expect((await slow.store.read(model))?.revision).toBe(2);
    expect(slow.count.edges).toBe(read);
  });

  it("finds no model that is in the trash, or never was", async () => {
    const model = await create();
    await store.read(model);
    await store.trash(model);

    expect(await store.read(model)).toBeNull();
    expect(await store.read(id(999))).toBeNull();
    expect(await store.read("nonsense")).toBeNull();
  });

  it("records who made a change, which is You unless it says otherwise", async () => {
    const model = await create();
    await change(model, [addNode(1)], { author: "Assistant" });
    await change(model, [addNode(2)]);

    expect((await history(model)).map((entry) => entry.author)).toEqual(["Assistant", "You"]);
  });
});

describe("models", () => {
  it("are listed with the newest change first", async () => {
    const first = await create("First");
    const second = await create("Second");
    expect((await store.list()).map((model) => model.id)).toEqual([second, first]);

    await change(first, [addNode(1)]);

    expect((await store.list()).map((model) => model.id)).toEqual([first, second]);
  });

  it("keep that order when made one straight after another", async () => {
    const made: string[] = [];
    for (let n = 0; n < 100; n += 1) made.push(await create());

    expect((await store.list()).map((model) => model.id)).toEqual(made.reverse());
  });

  it("are listed by id when their times are the same, in the trash too", async () => {
    const ids: string[] = [];
    for (let n = 0; n < 5; n += 1) ids.push(await create());
    ids.sort();
    const time = new Date();
    // Rewritten from last to first, so that the order rows happen to be stored in is not the order expected.
    for (const model of [...ids].reverse()) {
      await db.updateTable("models").set({ updated_at: time }).where("id", "=", model).execute();
    }
    expect((await store.list()).map((model) => model.id)).toEqual(ids);

    for (const model of [...ids].reverse()) {
      await db.updateTable("models").set({ deleted_at: time }).where("id", "=", model).execute();
    }
    expect((await store.listTrash()).map((model) => model.id)).toEqual(ids);
  });

  it("list their nodes and edges by id, whatever has been written since", async () => {
    const model = await create();
    await change(model, [addNode(2), addNode(3), addNode(1), addEdge(5, 1, 2), addEdge(4, 2, 3)]);
    await change(model, [
      { op: "updateNode", id: id(1), set: { name: "Renamed" } },
      { op: "updateEdge", id: id(4), set: { name: "Renamed" } },
    ]);

    const { nodes, edges } = await read(model);

    expect(nodes.map((item) => item.id)).toEqual([id(1), id(2), id(3)]);
    expect(edges.map((item) => item.id)).toEqual([id(4), id(5)]);
  });

  it("start empty, at revision 0", async () => {
    const summary = await store.create({ name: "Shop 🛒", description: "Where we sell" });

    expect(summary).toEqual({
      id: expect.any(String) as string,
      name: "Shop 🛒",
      description: "Where we sell",
      revision: 0,
      nodeCount: 0,
      edgeCount: 0,
      createdAt: new Date(summary.createdAt).toISOString(),
      updatedAt: summary.createdAt,
      deletedAt: null,
    });
    expect(await store.list()).toEqual([summary]);
    expect(await read(summary.id)).toEqual({
      id: summary.id,
      name: "Shop 🛒",
      description: "Where we sell",
      revision: 0,
      nodes: [],
      edges: [],
    });
  });

  it("keep the color and pattern of each connection when saved and duplicated", async () => {
    const model = await create();
    await change(model, [addNode(1), addNode(2), addEdge(3, 1, 2), addEdge(4, 2, 1, { color: "red" })]);
    await change(model, [{ op: "updateEdge", id: id(3), set: { color: "teal", pattern: "dash-dot" } }]);

    const copy = await store.duplicate(model, "Copy");

    const looks = async (of: string) =>
      (await read(of)).edges.map(({ color, pattern }) => `${color} ${pattern}`).sort();
    expect(await looks(model)).toEqual(["red null", "teal dash-dot"]);
    expect(await looks(copy!.id)).toEqual(["red null", "teal dash-dot"]);

    await change(model, [{ op: "updateEdge", id: id(3), set: { color: null, pattern: null } }]);
    expect(await looks(model)).toEqual(["null null", "red null"]);
  });

  it("keep a color through the statement the server before this one saves with", async () => {
    const model = await create();
    await change(model, [addNode(1), addNode(2), addEdge(3, 1, 2, { color: "red", pattern: "dotted" })]);
    const rows = [{ model_id: model, id: id(3), source_id: id(1), target_id: id(2), type: "", name: "Old", properties: {} }];

    await sql`
      insert into edges select * from jsonb_populate_recordset(null::edges, ${JSON.stringify(rows)}::jsonb)
      on conflict (model_id, id) do update set
        source_id = excluded.source_id, target_id = excluded.target_id, type = excluded.type,
        name = excluded.name, properties = excluded.properties
    `.execute(db);

    // Read by a new store, as this one holds the graph as it saved it.
    const stored = await new ModelStore(db).get(model);
    expect(stored?.document.edges).toEqual([edge(3, 1, 2, { name: "Old", color: "red", pattern: "dotted" })]);
  });

  it("read a color or a pattern that a later version saved as automatic", async () => {
    const model = await create();
    await change(model, [addNode(1), addNode(2), addEdge(3, 1, 2)]);
    await sql`update edges set color = 'turquoise', pattern = 'wavy'`.execute(db);

    const stored = await new ModelStore(db).get(model);

    expect(stored?.document.edges).toEqual([edge(3, 1, 2)]);
  });

  it("are duplicated with new ids, the same shape and no history", async () => {
    const model = (await store.create({ name: "Shop", description: "Original" })).id;
    await change(model, [
      addNode(1, { properties }),
      addNode(2, { parentId: id(1) }),
      addEdge(3, 1, 2),
      { op: "addEdge", edge: edge(4, 2, 2, { properties }) },
    ]);

    const copy = await store.duplicate(model, "Copy");

    expect(copy).toMatchObject({ name: "Copy", description: "Original", revision: 0, nodeCount: 2, edgeCount: 2 });
    const [original, duplicated] = [await read(model), await read(copy!.id)];
    const ids = (document: ModelDocument) => [...document.nodes, ...document.edges].map((item) => item.id);
    expect(ids(duplicated).filter((item) => ids(original).includes(item))).toEqual([]);
    // With each id replaced by a name for what it identifies, the two are the same.
    const shape = ({ nodes, edges }: ModelDocument) => {
      const names = new Map(nodes.map((item) => [item.id, item.name]));
      const nameOf = (nodeId: string | null) => nodeId && names.get(nodeId);
      return {
        nodes: nodes
          .map((item) => ({ ...item, id: "", parentId: nameOf(item.parentId) }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        edges: edges
          .map((item) => ({ ...item, id: "", sourceId: nameOf(item.sourceId), targetId: nameOf(item.targetId) }))
          .sort((a, b) => a.sourceId!.localeCompare(b.sourceId!)),
      };
    };
    expect(shape(duplicated)).toEqual(shape(original));
    expect(await history(copy!.id)).toEqual([]);
  });

  it("leave the list when trashed, and come back with their history", async () => {
    const model = await create();
    await change(model, [addNode(1)]);
    const before = await store.list();

    expect(await store.trash(model)).toBe(true);
    expect(await store.trash(model)).toBe(false);
    expect(await store.list()).toEqual([]);
    expect(await store.get(model)).toBeNull();
    expect(await change(model, [addNode(2)])).toEqual({ status: "not-found" });
    expect(await store.duplicate(model, "Copy")).toBeNull();
    expect(await store.listTrash()).toEqual([{ ...before[0], deletedAt: expect.any(String) as string }]);

    expect(await store.restore(model)).toBe(true);
    expect(await store.restore(model)).toBe(false);
    expect(await store.listTrash()).toEqual([]);
    expect(await store.list()).toEqual(before);
    expect(await history(model)).toHaveLength(1);
  });

  it("are purged once they have been in the trash for over 30 days", async () => {
    const now = new Date();
    const [old, recent, live] = [await create("Old"), await create("Recent"), await create("Live")];
    for (const [model, days] of [[old, 31], [recent, 29]] as const) {
      await change(model, [addNode(1), addNode(2, { parentId: id(1) }), addEdge(3, 1, 2)]);
      await store.trash(model);
      const deleted_at = new Date(now.getTime() - days * DAY);
      await db.updateTable("models").set({ deleted_at }).where("id", "=", model).execute();
    }

    expect(await store.purge(now)).toBe(1);

    expect((await store.listTrash()).map((model) => model.id)).toEqual([recent]);
    expect((await store.list()).map((model) => model.id)).toEqual([live]);
    expect(await history(old)).toEqual([]);
    for (const table of ["nodes", "edges"] as const) {
      const rows = await db.selectFrom(table).select("model_id").where("model_id", "=", old).execute();
      expect(rows).toEqual([]);
    }
  });
});

describe("the database", () => {
  it("plans each query for the tables as they are now", async () => {
    const { rows } = await sql`show plan_cache_mode`.execute(db);

    expect(rows).toEqual([{ plan_cache_mode: "force_custom_plan" }]);
  });

  // Led by the model instead, any of the three can be chosen for a lookup by primary key, which then reads the whole
  // model once for every row of a batch. Saving a large batch took over a minute that way.
  it("leads each secondary index with the node, not the model", async () => {
    const { rows } = await sql<{ indexname: string; indexdef: string }>`
      select indexname, indexdef from pg_indexes
      where indexname in ('nodes_by_parent', 'edges_by_source', 'edges_by_target')
      order by indexname
    `.execute(db);

    expect(rows.map(({ indexname, indexdef }) => [indexname, /\((.*)\)$/.exec(indexdef)?.[1]])).toEqual([
      ["edges_by_source", "source_id, model_id"],
      ["edges_by_target", "target_id, model_id"],
      ["nodes_by_parent", "parent_id, model_id"],
    ]);
  });

  it("is left as it is by migrating again", async () => {
    const model = await create();
    await change(model, [addNode(1)]);

    await migrate(db);

    expect((await read(model)).nodes).toEqual([node(1)]);
  });

  it("keeps an edge and a parent inside their own model", async () => {
    const [one, other] = [await create("One"), await create("Other")];
    await change(one, [addNode(1)]);
    await change(other, [addNode(2)]);

    await expect(
      sql`insert into edges values (${one}, ${id(3)}, ${id(1)}, ${id(2)}, '', '', '{}')`.execute(db),
    ).rejects.toThrow("foreign key");
    await expect(
      sql`update nodes set parent_id = ${id(2)} where model_id = ${one}`.execute(db),
    ).rejects.toThrow("foreign key");
  });
});
