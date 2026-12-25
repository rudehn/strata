import { randomId } from "../lib/randomId.ts";
import type {
  ChangeRequest,
  ChangeResponse,
  ChatRequest,
  CreateModelRequest,
  DuplicateModelRequest,
  ErrorResponse,
  ModelDocument,
  ModelSummary,
  Settings,
} from "@strata/core";

/** A request that did not succeed. A status of 0 means that no answer came. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Which operation was refused, when a change is answered with 422. */
  readonly index?: number;

  constructor(status: number, code: string, message: string, index?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.index = index;
  }
}

/** Tells this browser tab's changes apart from others, so that it can undo its own. */
export const sessionId = randomId();

const unexpected = (status: number) =>
  new ApiError(status, "unexpected", `The server gave an unexpected answer (${status}).`);

// The server can take 10 seconds over the largest batch.
const TIMEOUT = 60_000;
// In bytes a millisecond, about 256 kbit/s: the slowest link a large change is given the time to be sent over.
const SLOWEST_UPLOAD = 32;

interface Options {
  keepalive?: boolean;
  /** In milliseconds, on top of the time to send the body. A request without one waits as long as the browser does. */
  timeout?: number;
}

async function request<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  { keepalive, timeout }: Options = {},
): Promise<T> {
  let response: Response;
  let text: string;
  try {
    const json = body === undefined ? undefined : JSON.stringify(body);
    const sending = Math.ceil(new TextEncoder().encode(json).length / SLOWEST_UPLOAD);
    response = await fetch(`/api${path}`, {
      method,
      // The server takes no POST without it, even one with no body.
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: json,
      keepalive,
      signal: timeout === undefined ? undefined : AbortSignal.timeout(timeout + sending),
    });
    text = await response.text();
  } catch {
    throw new ApiError(0, "network", "Cannot reach the server. Check your connection and try again.");
  }
  let json: unknown;
  try {
    json = text === "" ? undefined : JSON.parse(text);
  } catch {
    // Something in between answered, such as a proxy with an error page.
    throw unexpected(response.status);
  }
  if (response.ok) return json as T;
  const error = (json as Partial<ErrorResponse> | null | undefined)?.error;
  // A gateway can answer in JSON too, and say "error" in its own way: only the server's answer names it by a code.
  if (typeof error?.code !== "string") throw unexpected(response.status);
  throw new ApiError(response.status, error.code, error.message, error.index);
}

// The restores still on their way. The list of models is not asked for until they are done, or a model restored
// just before going back to the list could be missing from it.
const restores = new Set<Promise<void>>();

function restore(id: string): Promise<void> {
  const sent = request<void>("POST", `/trash/${encodeURIComponent(id)}/restore`);
  restores.add(sent);
  const done = () => void restores.delete(sent);
  void sent.then(done, done);
  return sent;
}

async function listModels(): Promise<ModelSummary[]> {
  await Promise.allSettled(restores);
  return request<ModelSummary[]>("GET", "/models");
}

const model = (id: string) => `/models/${encodeURIComponent(id)}`;

export const api = {
  settings: () => request<Settings>("GET", "/settings"),
  listModels,
  listTrash: () => request<ModelSummary[]>("GET", "/trash"),
  createModel: (body: CreateModelRequest) => request<ModelSummary>("POST", "/models", body),
  // Saving waits for these two, so neither may hang for good. A change that arrived after all is harmless to repeat.
  getModel: (id: string) => request<ModelDocument>("GET", model(id), undefined, { timeout: TIMEOUT }),
  /** With keepalive the request is sent even as the page closes, if it is small enough. */
  changeModel: (id: string, body: ChangeRequest, options?: { keepalive: boolean }) =>
    request<ChangeResponse>("POST", `${model(id)}/changes`, body, { ...options, timeout: TIMEOUT }),
  /** The answer as it streams in, whatever its status. Rejects when none comes, or the signal gives it up. */
  chat: (id: string, body: ChatRequest, signal: AbortSignal) =>
    fetch(`/api${model(id)}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }),
  duplicateModel: (id: string, body: DuplicateModelRequest) =>
    request<ModelSummary>("POST", `${model(id)}/duplicate`, body),
  deleteModel: (id: string) => request<void>("DELETE", model(id)),
  restoreModel: restore,
};
