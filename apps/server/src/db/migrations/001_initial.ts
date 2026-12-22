import { sql } from "kysely";
import type { Kysely } from "kysely";

// References within a model are checked at the end of the transaction, so a batch can be written in any order.
const statements = [
  sql`create table models (
    id uuid primary key,
    name text not null,
    description text not null,
    revision integer not null default 0,
    created_at timestamptz not null default statement_timestamp(),
    updated_at timestamptz not null default statement_timestamp(),
    deleted_at timestamptz
  )`,
  sql`create table nodes (
    model_id uuid not null references models on delete cascade,
    id uuid not null,
    parent_id uuid,
    type text not null,
    name text not null,
    description text not null,
    properties jsonb not null,
    x double precision,
    y double precision,
    width double precision not null,
    height double precision not null,
    primary key (model_id, id),
    foreign key (model_id, parent_id) references nodes (model_id, id) deferrable initially deferred
  )`,
  // Without these, removing each node would search the whole model for its contents and edges.
  // They lead with the node, so that no lookup by primary key, which starts with the model, can prefer one.
  sql`create index nodes_by_parent on nodes (parent_id, model_id)`,
  sql`create table edges (
    model_id uuid not null references models on delete cascade,
    id uuid not null,
    source_id uuid not null,
    target_id uuid not null,
    type text not null,
    name text not null,
    properties jsonb not null,
    primary key (model_id, id),
    foreign key (model_id, source_id) references nodes (model_id, id) deferrable initially deferred,
    foreign key (model_id, target_id) references nodes (model_id, id) deferrable initially deferred
  )`,
  sql`create index edges_by_source on edges (source_id, model_id)`,
  sql`create index edges_by_target on edges (target_id, model_id)`,
  sql`create table changes (
    model_id uuid not null references models on delete cascade,
    revision integer not null,
    batch_id text not null,
    author text not null,
    session_id text not null,
    summary text not null,
    operations jsonb not null,
    effects jsonb not null,
    created_at timestamptz not null default clock_timestamp(),
    primary key (model_id, revision),
    unique (model_id, batch_id)
  )`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await statement.execute(db);
}
