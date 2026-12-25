// What the server's REST API sends and receives, shared by the server and the web app: types, and the limits that both
// have to keep to.
import type { Effect } from "./apply.ts";
import type { Proposal } from "./proposal.ts";
import { LIMITS } from "./schema.ts";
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
  /** Who the change is recorded as, "You" when absent. An accepted proposal is the Assistant's. */
  author?: "You" | "Assistant";
}

export interface ChangeResponse {
  revision: number;
  /** What the batch did to the graph the server applied it to. A repeated batch gets the same answer. */
  effects: Effect[];
}

/** The answer to GET /api/settings. */
export interface Settings {
  /** null where no language model is set up, and so there is no chat. */
  /** `keyed` says that the server has a key for it, which asking then spends. */
  chat: { model: string; sentTo: string; keyed: boolean } | null;
}

/** The body of POST /api/models/:id/chat, whose answer is streamed. */
export interface ChatRequest {
  /** The conversation so far, ending in the person's new message. The server checks it. */
  messages: unknown[];
  /** The open proposal, which the browser holds. */
  proposal: Proposal | null;
}

/** Sent beside an answer, as its extra "proposal", whenever the open proposal changes. */
export interface ProposalUpdate {
  proposal: Proposal | null;
  /** The revision of the model that the proposal was made against. */
  revision: number;
}

/** What a ChatNote holds at most: how many selected and how much news, and how long a name. */
export const CHAT_NOTE_LIMITS = { selected: 100, news: 100, name: LIMITS.name };

/** What the person's app notes with each message, so that "this" and "here" mean something. */
export interface ChatNote {
  /** The open layer, or null for the top of the model. */
  layer: { id: string; name: string } | null;
  selected: { kind: "node" | "connection"; id: string; name: string }[];
  /** How many more are selected than are listed. */
  more: number;
  /** What became of the proposal since the last message, in order. "broken": an answer that changed it broke off. */
  news: ("accepted" | "discarded" | "undone" | "redone" | "broken")[];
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
