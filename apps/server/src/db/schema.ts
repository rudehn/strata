import type { Effect, Operation, Properties } from "@strata/core";
import type { ColumnType, Generated, JSONColumnType } from "kysely";

type Timestamp = ColumnType<Date, Date | undefined, Date>;

export interface ModelTable {
  id: string;
  name: string;
  description: string;
  revision: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
  deleted_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

export interface NodeTable {
  model_id: string;
  id: string;
  parent_id: string | null;
  type: string;
  name: string;
  description: string;
  properties: JSONColumnType<Properties>;
  x: number | null;
  y: number | null;
  width: number;
  height: number;
}

export interface EdgeTable {
  model_id: string;
  id: string;
  source_id: string;
  target_id: string;
  type: string;
  name: string;
  // Added by addColumns, not by the migration. Text, as a later version may know more names than this one.
  color: string | null;
  pattern: string | null;
  properties: JSONColumnType<Properties>;
}

export interface ChangeTable {
  model_id: string;
  revision: number;
  batch_id: string;
  author: string;
  session_id: string;
  summary: string;
  // pg would send a JavaScript array as a Postgres one, so these are written as JSON text.
  operations: ColumnType<Operation[], string, never>;
  effects: ColumnType<Effect[], string, never>;
  created_at: Timestamp;
}

export interface Database {
  models: ModelTable;
  nodes: NodeTable;
  edges: EdgeTable;
  changes: ChangeTable;
}
