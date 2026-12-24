import { randomUUID } from "node:crypto";
import { applyBatch, EDGE_COLORS, EDGE_PATTERNS, TRASH_DAYS } from "@strata/core";
import type {
  ChangeRequest,
  Effect,
  Graph,
  GraphEdge,
  GraphNode,
  ModelDocument,
  ModelSummary,
  OperationError,
} from "@strata/core";
import { sql } from "kysely";
import type { Kysely, Selectable } from "kysely";
import { ping } from "../db/connect.ts";
import type { Database, EdgeTable, ModelTable, NodeTable } from "../db/schema.ts";

/** A model as read, with when it was last changed: restoring a backup takes the revision back, but not the clock. */
export interface StoredModel {
  document: ModelDocument;
  updatedAt: Date;
}

export type ChangeResult =
  // The effects are what the batch did to the graph it was applied to, which may not be the one its sender had.
  | { status: "applied"; revision: number; effects: Effect[] }
  | { status: "invalid"; error: OperationError }
  | { status: "stale"; revision: number }
  | { status: "not-found" };

// The container's health check allows 5 seconds.
const PING_WITHIN = 3000;
const CACHED_GRAPHS = 8;
// From this many nodes, planning the checks of each removed one afresh costs more than all else in the deletion.
const PLAN_ONCE_FROM = 1000;

type ModelRow = Selectable<ModelTable>;

/** A graph as kept, and what tells it from the model's other states, as the ETag does. */
interface Versioned {
  revision: number;
  updatedAt: Date;
  graph: Graph;
}

// Postgres raises an error for a malformed uuid, where the answer is only that there is no such model.
const isId = (value: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

const liveModel = (db: Kysely<Database>, id: string) =>
  db.selectFrom("models").selectAll().where("id", "=", id).where("deleted_at", "is", null);

const summaries = (db: Kysely<Database>) =>
  db
    .selectFrom("models")
    .selectAll()
    .select([
      sql<number>`(select count(*)::int from nodes where nodes.model_id = models.id)`.as("node_count"),
      sql<number>`(select count(*)::int from edges where edges.model_id = models.id)`.as("edge_count"),
    ]);

const summaryOf = (row: ModelRow, nodeCount: number, edgeCount: number): ModelSummary => ({
  id: row.id,
  name: row.name,
  description: row.description,
  revision: row.revision,
  nodeCount,
  edgeCount,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
  deletedAt: row.deleted_at?.toISOString() ?? null,
});

const insertModel = (db: Kysely<Database>, name: string, description: string) =>
  db.insertInto("models").values({ id: randomUUID(), name, description }).returningAll().executeTakeFirstOrThrow();

const nodeOf = (row: Selectable<NodeTable>): GraphNode => ({
  id: row.id,
  parentId: row.parent_id,
  type: row.type,
  name: row.name,
  description: row.description,
  properties: row.properties,
  x: row.x,
  y: row.y,
  width: row.width,
  height: row.height,
});

// A later version may save a name that this one does not know, which reads as automatic.
const known = <T extends string>(names: readonly T[], saved: string | null): T | null =>
  names.find((name) => name === saved) ?? null;

const edgeOf = (row: Selectable<EdgeTable>): GraphEdge => ({
  id: row.id,
  sourceId: row.source_id,
  targetId: row.target_id,
  type: row.type,
  name: row.name,
  color: known(EDGE_COLORS, row.color),
  pattern: known(EDGE_PATTERNS, row.pattern),
  properties: row.properties,
});

async function readGraph(db: Kysely<Database>, { id, name, description }: ModelRow): Promise<Graph> {
  const nodes = await db.selectFrom("nodes").selectAll().where("model_id", "=", id).orderBy("id").execute();
  const edges = await db.selectFrom("edges").selectAll().where("model_id", "=", id).orderBy("id").execute();
  return {
    name,
    description,
    nodes: new Map(nodes.map((row) => [row.id, nodeOf(row)])),
    edges: new Map(edges.map((row) => [row.id, edgeOf(row)])),
  };
}

// Rows travel as one JSON parameter, because a statement takes at most 65,535 and a batch can need more.

/** Inserts nodes, or overwrites those already there. */
async function saveNodes(db: Kysely<Database>, modelId: string, nodes: GraphNode[]): Promise<void> {
  if (nodes.length === 0) return;
  const rows = nodes.map(({ parentId, ...node }) => ({ ...node, model_id: modelId, parent_id: parentId }));
  await sql`
    insert into nodes select * from jsonb_populate_recordset(null::nodes, ${JSON.stringify(rows)}::jsonb)
    on conflict (model_id, id) do update set
      parent_id = excluded.parent_id, type = excluded.type, name = excluded.name,
      description = excluded.description, properties = excluded.properties,
      x = excluded.x, y = excluded.y, width = excluded.width, height = excluded.height
  `.execute(db);
}

/** Inserts edges, or overwrites those already there. */
async function saveEdges(db: Kysely<Database>, modelId: string, edges: GraphEdge[]): Promise<void> {
  if (edges.length === 0) return;
  const rows = edges.map(({ sourceId, targetId, ...edge }) => ({
    ...edge,
    model_id: modelId,
    source_id: sourceId,
    target_id: targetId,
  }));
  await sql`
    insert into edges select * from jsonb_populate_recordset(null::edges, ${JSON.stringify(rows)}::jsonb)
    on conflict (model_id, id) do update set
      source_id = excluded.source_id, target_id = excluded.target_id, type = excluded.type,
      name = excluded.name, color = excluded.color, pattern = excluded.pattern, properties = excluded.properties
  `.execute(db);
}

async function deleteRows(db: Kysely<Database>, table: "nodes" | "edges", modelId: string, ids: string[]) {
  if (ids.length === 0) return;
  await sql`delete from ${sql.table(table)} where model_id = ${modelId} and id = any(${ids}::uuid[])`.execute(db);
}

/**
 * For the rest of the transaction, has each foreign key check planned once instead of once for every row, for a
 * deletion of many. The connection would keep such a plan and use it for its next large deletion, when a table that
 * was tiny for this one may have grown and would be searched row by row, so it first forgets the plans it has.
 */
async function planChecksOnce(db: Kysely<Database>): Promise<void> {
  await sql`discard plans`.execute(db);
  await sql`set local plan_cache_mode = force_generic_plan`.execute(db);
}

/** Writes the nodes and edges that the effects mention, as the graph now holds them. */
async function writeEffects(db: Kysely<Database>, modelId: string, graph: Graph, effects: Effect[]): Promise<void> {
  const touched = { node: new Set<string>(), edge: new Set<string>() };
  for (const { entity, id } of effects) {
    if (entity !== "model") touched[entity].add(id);
  }
  const split = <T>(ids: Set<string>, records: ReadonlyMap<string, T>) => {
    const kept: T[] = [];
    const removed: string[] = [];
    for (const id of ids) {
      const record = records.get(id);
      if (record) kept.push(record);
      else removed.push(id);
    }
    return { kept, removed };
  };
  const nodes = split(touched.node, graph.nodes);
  const edges = split(touched.edge, graph.edges);
  if (nodes.removed.length >= PLAN_ONCE_FROM) await planChecksOnce(db);
  await deleteRows(db, "edges", modelId, edges.removed);
  await deleteRows(db, "nodes", modelId, nodes.removed);
  await saveNodes(db, modelId, nodes.kept);
  await saveEdges(db, modelId, edges.kept);
}

/** All reads and writes of models. Callers parse what they pass in; the store checks no values again. */
export class ModelStore {
  readonly #db: Kysely<Database>;
  // The most recently used graphs, least recent first, each with when it was seen in the database.
  readonly #graphs = new Map<string, Versioned & { seen: number }>();
  // The graphs being read now, by the model and its version.
  readonly #reading = new Map<string, Promise<Graph>>();
  // Counts the sightings, to tell which of two is later. A restored backup takes revision and time back, so they cannot.
  #seen = 0;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  /** Fails unless the database answers within a few seconds. */
  async ping(): Promise<void> {
    await ping(this.#db, PING_WITHIN);
  }

  /** Newest change first. */
  async list(): Promise<ModelSummary[]> {
    const rows = await summaries(this.#db)
      .where("deleted_at", "is", null)
      .orderBy("updated_at", "desc")
      .orderBy("id")
      .execute();
    return rows.map((row) => summaryOf(row, row.node_count, row.edge_count));
  }

  /** Most recently deleted first. */
  async listTrash(): Promise<ModelSummary[]> {
    const rows = await summaries(this.#db)
      .where("deleted_at", "is not", null)
      .orderBy("deleted_at", "desc")
      .orderBy("id")
      .execute();
    return rows.map((row) => summaryOf(row, row.node_count, row.edge_count));
  }

  async create({ name, description }: { name: string; description: string }): Promise<ModelSummary> {
    return summaryOf(await insertModel(this.#db, name, description), 0, 0);
  }

  async get(id: string): Promise<StoredModel | null> {
    if (!isId(id)) return null;
    return this.#snapshot(async (trx) => {
      const model = await liveModel(trx, id).executeTakeFirst();
      if (!model) return null;
      const { name, description, nodes, edges } = await readGraph(trx, model);
      return {
        document: {
          id: model.id,
          name,
          description,
          revision: model.revision,
          nodes: [...nodes.values()],
          edges: [...edges.values()],
        },
        updatedAt: model.updated_at,
      };
    });
  }

  /** The model's graph and revision, kept in memory and read again only when the model has changed. */
  async read(id: string): Promise<{ graph: Graph; revision: number } | null> {
    if (!isId(id)) return null;
    let seen = 0;
    const version = await this.#snapshot(async (trx): Promise<Versioned | null> => {
      const model = await liveModel(trx, id).executeTakeFirst();
      if (!model) return null;
      seen = ++this.#seen;
      const graph = this.#kept(model) ?? (await this.#readOnce(trx, model));
      return { revision: model.revision, updatedAt: model.updated_at, graph };
    });
    if (!version) return null;
    this.#remember(id, version, seen);
    return { graph: version.graph, revision: version.revision };
  }

  /**
   * Applies a batch and records it. The operations must already have been parsed by batchSchema:
   * applyBatch checks how they fit the graph, not their field values, and neither does the store.
   */
  async change(id: string, request: ChangeRequest): Promise<ChangeResult> {
    if (!isId(id)) return { status: "not-found" };
    const { batchId, sessionId, summary, operations, expectedRevision, author = "You" } = request;
    // The graph as the database holds it once the transaction has committed.
    let committed: Versioned | undefined;

    const result = await this.#db.transaction().execute(async (trx): Promise<ChangeResult> => {
      // The lock makes changes to one model take turns.
      const model = await liveModel(trx, id).forUpdate().executeTakeFirst();
      if (!model) return { status: "not-found" };

      // Before the revision check: a retry of a batch that got through expects the revision it started from.
      const repeated = await trx
        .selectFrom("changes")
        .select(["revision", "effects"])
        .where("model_id", "=", id)
        .where("batch_id", "=", batchId)
        .executeTakeFirst();
      if (repeated) return { status: "applied", ...repeated };
      if (expectedRevision !== undefined && expectedRevision !== model.revision) {
        return { status: "stale", revision: model.revision };
      }

      const current = this.#kept(model) ?? (await readGraph(trx, model));
      const applied = applyBatch(current, operations);
      if (!applied.ok) {
        committed = { revision: model.revision, updatedAt: model.updated_at, graph: current };
        return { status: "invalid", error: applied.error };
      }
      const { graph, effects } = applied;

      const revision = model.revision + 1;
      await writeEffects(trx, id, graph, effects);
      const { updated_at: updatedAt } = await trx
        .updateTable("models")
        // The time of writing, not of the transaction's start, which may have been spent waiting for the lock.
        .set({ name: graph.name, description: graph.description, revision, updated_at: sql<Date>`clock_timestamp()` })
        .where("id", "=", id)
        .returning("updated_at")
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("changes")
        .values({
          model_id: id,
          revision,
          batch_id: batchId,
          author,
          session_id: sessionId,
          summary,
          operations: JSON.stringify(operations),
          effects: JSON.stringify(effects),
        })
        .execute();
      committed = { revision, updatedAt, graph };
      return { status: "applied", revision, effects };
    });

    // Only now, because until the commit the database may still refuse the change.
    if (committed) this.#remember(id, committed, ++this.#seen);
    return result;
  }

  /** A copy with new ids throughout and no history. */
  async duplicate(id: string, name: string): Promise<ModelSummary | null> {
    if (!isId(id)) return null;
    return this.#snapshot(async (trx) => {
      const source = await liveModel(trx, id).executeTakeFirst();
      if (!source) return null;
      const graph = await readGraph(trx, source);
      const copy = await insertModel(trx, name, source.description);
      const ids = new Map<string, string>([...graph.nodes.keys()].map((nodeId) => [nodeId, randomUUID()]));
      const newId = (nodeId: string) => ids.get(nodeId) as string;
      const nodes = [...graph.nodes.values()].map((node) => ({
        ...node,
        id: newId(node.id),
        parentId: node.parentId && newId(node.parentId),
      }));
      const edges = [...graph.edges.values()].map((edge) => ({
        ...edge,
        id: randomUUID(),
        sourceId: newId(edge.sourceId),
        targetId: newId(edge.targetId),
      }));
      await saveNodes(trx, copy.id, nodes);
      await saveEdges(trx, copy.id, edges);
      return summaryOf(copy, nodes.length, edges.length);
    });
  }

  async trash(id: string): Promise<boolean> {
    if (!isId(id)) return false;
    const { numUpdatedRows } = await this.#db
      .updateTable("models")
      .set({ deleted_at: sql<Date>`clock_timestamp()` })
      .where("id", "=", id)
      .where("deleted_at", "is", null)
      .executeTakeFirstOrThrow();
    return numUpdatedRows > 0n;
  }

  async restore(id: string): Promise<boolean> {
    if (!isId(id)) return false;
    const { numUpdatedRows } = await this.#db
      .updateTable("models")
      .set({ deleted_at: null })
      .where("id", "=", id)
      .where("deleted_at", "is not", null)
      .executeTakeFirstOrThrow();
    return numUpdatedRows > 0n;
  }

  /** Deletes for good what has been in the trash for over 30 days, and says how many models that was. */
  async purge(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - TRASH_DAYS * 24 * 60 * 60 * 1000);
    const { numDeletedRows } = await this.#db
      .deleteFrom("models")
      .where("deleted_at", "<", cutoff)
      .executeTakeFirstOrThrow();
    return Number(numDeletedRows);
  }

  /** Runs reads that must agree with each other, however the model changes meanwhile. */
  #snapshot<T>(run: (trx: Kysely<Database>) => Promise<T>): Promise<T> {
    return this.#db.transaction().setIsolationLevel("repeatable read").execute(run);
  }

  /** The kept graph, if it is still the model's. */
  #kept({ id, revision, updated_at }: ModelRow): Graph | undefined {
    const kept = this.#graphs.get(id);
    return kept?.revision === revision && kept.updatedAt.getTime() === updated_at.getTime() ? kept.graph : undefined;
  }

  /** Reads a model's graph, or waits for the read of the same version that is under way. */
  #readOnce(trx: Kysely<Database>, model: ModelRow): Promise<Graph> {
    const version = `${model.id} ${model.revision} ${model.updated_at.getTime()}`;
    let reading = this.#reading.get(version);
    if (!reading) {
      reading = readGraph(trx, model).finally(() => this.#reading.delete(version));
      this.#reading.set(version, reading);
    }
    return reading;
  }

  #remember(id: string, version: Versioned, seen: number): void {
    // A read that began before a change can end after it, and must not put the older graph back.
    if ((this.#graphs.get(id)?.seen ?? 0) > seen) return;
    // Deleting first moves the model to the end of the map's order.
    this.#graphs.delete(id);
    this.#graphs.set(id, { ...version, seen });
    const [oldest] = this.#graphs.keys();
    if (this.#graphs.size > CACHED_GRAPHS && oldest !== undefined) this.#graphs.delete(oldest);
  }
}
