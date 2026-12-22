// A stand-in for fetch in component tests: answers by method and path, and keeps what it was sent.
import { vi } from "vitest";
import type { ModelSummary } from "@strata/core";

export interface Sent {
  method: string;
  path: string;
  type: string | null;
  body: unknown;
}

type Answer = { status?: number; body?: unknown } | "offline" | "silent";

/** An answer to give later, when the test says. */
export function later() {
  let give: (answer: Answer) => void = () => {};
  const answer = new Promise<Answer>((resolve) => (give = resolve));
  return { answer, give };
}

export function fakeServer(answers: Record<string, Answer | Promise<Answer> | Answer[]>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    sent.push({ method, path, type: new Headers(init.headers).get("content-type"), body });
    const queue = answers[`${method} ${path}`];
    // A list is answered in turn, and its last entry from then on.
    const answer = await (Array.isArray(queue) ? (queue.length > 1 ? queue.shift() : queue[0]) : queue);
    if (answer === undefined) throw new Error(`Nothing answers ${method} ${path}.`);
    if (answer === "offline") throw new TypeError("Failed to fetch");
    if (answer === "silent") {
      // Nothing comes, until whoever asked gives up.
      return new Promise<Response>((_resolve, reject) => {
        const give = () => reject(new DOMException("The request was given up.", "AbortError"));
        if (init.signal?.aborted) give();
        init.signal?.addEventListener("abort", give);
      });
    }
    const { status = 200, body: reply } = answer;
    return new Response(reply === undefined ? null : JSON.stringify(reply), { status });
  });
  return sent;
}

export const summary = (fields: Partial<ModelSummary> = {}): ModelSummary => ({
  id: "m1",
  name: "Shop",
  description: "",
  revision: 0,
  nodeCount: 0,
  edgeCount: 0,
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  deletedAt: null,
  ...fields,
});
