// A store on a database of its own, for one test file.
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { ChangeRequest, Graph, ModelDocument, Operation } from "@strata/core";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { connect } from "../db/connect.ts";
import { migrate } from "../db/migrate.ts";
import type { Database } from "../db/schema.ts";
import { ModelStore } from "./modelStore.ts";

let batches = 0;
export const request = (operations: Operation[], fields: Partial<ChangeRequest> = {}): ChangeRequest => ({
  batchId: `batch-${++batches}`,
  sessionId: "session-1",
  summary: "Edit",
  operations,
  ...fields,
});

/** Starts Postgres before the file's tests, and empties it before each of them. */
export function useStore() {
  let container: StartedPostgreSqlContainer;
  let db: Kysely<Database>;
  let store: ModelStore;

  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:16.15-alpine").start();
    // No limit on connecting: nothing here tests it, and a busy machine can take longer than the server allows.
    db = connect(container.getConnectionUri(), 0);
    await migrate(db);
  }, 180_000);

  afterAll(async () => {
    await db?.destroy();
    await container?.stop();
  });

  beforeEach(async () => {
    await sql`truncate models cascade`.execute(db);
    store = new ModelStore(db);
  }, 120_000);

  const create = async (name = "Shop") => (await store.create({ name, description: "" })).id;

  const change = (model: string, operations: Operation[], fields?: Partial<ChangeRequest>) =>
    store.change(model, request(operations, fields));

  async function read(model: string): Promise<ModelDocument> {
    const document = (await store.get(model))?.document;
    if (!document) throw new Error(`Model ${model} is missing.`);
    return document;
  }

  /** A stored model as core's graph, so that the two can be compared without regard to order. */
  async function graphOf(model: string): Promise<Graph> {
    const { name, description, nodes, edges } = await read(model);
    return {
      name,
      description,
      nodes: new Map(nodes.map((item) => [item.id, item])),
      edges: new Map(edges.map((item) => [item.id, item])),
    };
  }

  const history = (model: string) =>
    db.selectFrom("changes").selectAll().where("model_id", "=", model).orderBy("revision").execute();

  return {
    /** Where the database is, for a test that needs a connection of its own. */
    get url() {
      return container.getConnectionUri();
    },
    get db() {
      return db;
    },
    get store() {
      return store;
    },
    create,
    change,
    read,
    graphOf,
    history,
  };
}
