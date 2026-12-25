// What the chat's tests share: a chat route that says what a test tells it to, tabs with the editor open, and fake
// timers that leave the storage and the channel between tabs running.
import "fake-indexeddb/auto";
import { extendProposal } from "@strata/core";
import type { ChatRequest, Operation, Proposal } from "@strata/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, vi } from "vitest";
import { open, server } from "../editor/storeTesting.ts";
import { createChat } from "./chatStore.ts";

/** One request for an answer, which the test answers by hand. */
export interface Asked {
  path: string;
  body: ChatRequest;
  signal: AbortSignal;
  /** Parts of the answer, as the server writes them. */
  say(...chunks: object[]): Promise<void>;
  text(text: string): Promise<void>;
  propose(proposal: Proposal | null, revision?: number): Promise<void>;
  /** The answer ends well. */
  finish(metadata?: object): Promise<void>;
  /** The stream closes before the answer is over, as when the server restarts. */
  cutOff(): Promise<void>;
  fail(failure: object): Promise<void>;
}

export let asked: Asked[] = [];
/** Given in place of the next answers: a status, or no answer at all. */
export let refusals: (number | "offline")[] = [];
/** What GET /api/models and /api/trash list. */
export let listed: { models: string[]; trash: string[]; laterModels?: string[] };

let answers = 0;

function answering(path: string, body: ChatRequest, signal: AbortSignal): Response {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (given) => void (controller = given) });
  let open = true;
  const end = (close: () => void) => {
    if (open) close();
    open = false;
  };
  signal.addEventListener("abort", () => end(() => controller.error(signal.reason)));
  const id = `answer-${++answers}`;
  let said = 0;
  const say = async (...chunks: object[]) => {
    // Nothing arrives once the answer has been given up.
    if (!open) return settle();
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
    await settle();
  };
  asked.push({
    path,
    body,
    signal,
    say,
    async text(text) {
      const part = `text-${++said}`;
      await say({ type: "text-start", id: part }, { type: "text-delta", id: part, delta: text }, { type: "text-end", id: part });
    },
    propose: (proposal, revision = 0) => say({ type: "data-proposal", data: { proposal, revision }, transient: true }),
    async finish(metadata) {
      await say({ type: "finish-step" }, { type: "finish", ...(metadata && { messageMetadata: metadata }) });
      end(() => controller.close());
      await settle();
    },
    async cutOff() {
      end(() => controller.close());
      await settle();
    },
    async fail(failure) {
      await say({ type: "error", errorText: JSON.stringify(failure) });
      end(() => controller.close());
      await settle();
    },
  });
  // The start of every answer.
  void say({ type: "start", messageId: id }, { type: "start-step" });
  return new Response(stream, { headers: { "content-type": "text/event-stream" } });
}

/** Lets everything happen that does not wait for a timer: promises, the storage and the channel between tabs. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 60; turn++) await new Promise((resolve) => setImmediate(resolve));
}

export async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

let models = 0;
/** A model of each test's own: chats of earlier tests still listen for theirs. */
export let modelId: string;

/** A tab with the model's editor and chat open. */
export async function openTab() {
  const editor = open();
  const chat = createChat(modelId, editor.store).store;
  await settle();
  return {
    editor,
    chat,
    get state() {
      return chat.getState();
    },
    get last() {
      return chat.getState().messages.at(-1);
    },
    /** What has been said, in short. */
    said: () =>
      chat.getState().messages.map(({ message }) =>
        `${message.role}: ${message.parts.map((part) => (part.type === "text" ? part.text : part.type)).join("")}`,
      ),
    /** Sends, and gives the request for the answer. */
    async send(text: string): Promise<Asked> {
      const before = asked.length;
      void chat.getState().send(text, NOTHING);
      // Much that is still being written takes its time.
      for (let tries = 0; tries < 20 && asked.length === before; tries++) await settle();
      if (asked.length === before) throw new Error("No answer was asked for.");
      return asked.at(-1)!;
    },
  };
}

export const NOTHING = { layer: null, selected: [], more: 0 };

/** A proposal of these operations for the model as the server has it. */
export function proposalOf(...operations: Operation[]): Proposal {
  const extended = extendProposal(server.graph, null, operations);
  if (!extended.ok || !extended.proposal) throw new Error("No proposal was made.");
  return extended.proposal;
}

/** The note sent with a request's last message. */
export const noteOf = ({ body }: Asked) =>
  (body.messages.at(-1) as { parts: { type: string; data?: { news: string[] } }[] }).parts.find(
    (part) => part.type === "data-note",
  )!.data!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  asked = [];
  refusals = [];
  modelId = `20000000-0000-4000-8000-${String(++models).padStart(12, "0")}`;
  listed = { models: [modelId], trash: [] };
  vi.stubGlobal("indexedDB", new IDBFactory());
  // A promise, as fetch gives, which a throw rejects.
  // eslint-disable-next-line @typescript-eslint/require-await
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    if (path === "/api/models") {
      const { models, laterModels } = listed;
      listed.models = [...models, ...(laterModels ?? [])];
      return Response.json(models.map((id) => ({ id })));
    }
    if (path === "/api/trash") return Response.json(listed.trash.map((id) => ({ id })));
    const refusal = refusals.shift();
    if (refusal === "offline") throw new TypeError("Failed to fetch");
    if (refusal !== undefined) return new Response("{}", { status: refusal });
    return answering(path, JSON.parse(init.body as string) as ChatRequest, init.signal!);
  });
  localStorage.clear();
});

afterEach(async () => {
  await settle();
});
