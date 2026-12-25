import { afterEach, beforeEach, expect, vi } from "vitest";
import { z } from "zod";
import { readAnswer, userMessage } from "./client.ts";
import type { Failure, Message } from "./client.ts";
import { ToolError } from "./index.ts";
import type { Agent, Tool } from "./index.ts";

/** A made-up tool that finds things, whose answer differs for the language model and for people. */
export const search: Tool<{ text: string }> = {
  name: "search",
  description: "Finds things by name.",
  input: z.object({ text: z.string() }),
  run({ text }) {
    if (text === "nothing") return Promise.reject(new ToolError('Nothing is called "nothing". Try another name.'));
    if (text === "broken") return Promise.reject(new Error("password=hunter2"));
    return Promise.resolve({
      title: `Searched for "${text}": 1 found`,
      text: `node 1a2b3c4d "${text}"`,
      links: [{ kind: "node", id: "1a2b3c4d", name: text }],
    });
  },
};

export const INSTRUCTIONS = "Answer about the made-up model.";

export interface Asked {
  messages?: unknown;
  signal?: AbortSignal;
  tools?: readonly Tool[];
  failures?: Failure[];
  start?: Parameters<Agent["converse"]>[0]["start"];
}

export const ask = (agent: Agent, asked: Asked = {}): Promise<Response> =>
  agent.converse({
    instructions: INSTRUCTIONS,
    messages: "messages" in asked ? asked.messages : [userMessage("u1", "Where is the disk?").raw],
    tools: asked.tools ?? [search],
    signal: asked.signal ?? new AbortController().signal,
    noteText: (note) => `Note: ${JSON.stringify(note)}`,
    onFailure: (failure) => asked.failures?.push(failure),
    ...(asked.start && { start: asked.start }),
  });

/** Reads an answer to its end, or to the first state for which `until` says so. */
export async function read(
  response: Response,
  options: { until?: (message: Message) => boolean; extra?: (name: string, data: unknown) => void } = {},
): Promise<{ last: Message | undefined; states: Message[]; error: unknown }> {
  const states: Message[] = [];
  let error: unknown;
  try {
    for await (const message of readAnswer(response, options.extra ?? (() => {}))) {
      states.push(message);
      if (options.until?.(message)) break;
    }
  } catch (thrown) {
    error = thrown;
  }
  return { last: states.at(-1), states, error };
}

/** A promise to be settled by hand, to hold a scripted language model back. */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open = () => {};
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

/**
 * Holds the tests of a file to writing nothing: the SDK warns through the process about what it drops, and would log a
 * failed request whole on the console.
 */
export function expectSilence(): void {
  const written = vi.fn();
  beforeEach(() => {
    written.mockClear();
    for (const level of ["log", "warn", "error", "info", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation(written);
    }
    vi.spyOn(process, "emitWarning").mockImplementation(written);
  });
  afterEach(() => {
    expect(written).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}
