// What the server's REST API sends and receives. Types only, shared by the server and the web app.
import type { GraphEdge, GraphNode, Operation } from "./schema.ts";

export interface ModelSummary {
  id: string;
  name: string;
  description: string;
  revision: number;
  nodeCount: number;
  edgeCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ModelDocument {
  id: string;
  name: string;
  description: string;
  revision: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** The body of POST /api/models. */
export interface CreateModelRequest {
  name: string;
  description: string;
}

/** The body of POST /api/models/:id/duplicate. */
export interface DuplicateModelRequest {
  name: string;
}

/** The body of POST /api/models/:id/changes. */
export interface ChangeRequest {
  batchId: string;
  sessionId: string;
  summary: string;
  operations: Operation[];
  expectedRevision?: number;
}

export interface ChangeResponse {
  revision: number;
}

/** The body of every response that is not a success. */
export interface ErrorResponse {
  error: {
    code: string;
    message: string;
    /** Which operation was refused, when a change is answered with 422. */
    index?: number;
  };
}
