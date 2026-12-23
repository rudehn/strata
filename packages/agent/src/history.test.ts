import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userMessage } from "./client.ts";
import type { Message } from "./client.ts";
import { claude, fakeFetch } from "./fakeProviders.ts";
import type { Sent } from "./fakeProviders.ts";
import { createAgent, InvalidConversation } from "./index.ts";
import { ask, read, search } from "./testSupport.ts";
import type { Tool } from "./index.ts";

// The SDK warns on the console about what it drops, and would log a failed request whole.
const written = vi.fn();
beforeEach(() => {
  for (const level of ["log", "warn", "error", "info", "debug"] as const)
    vi.spyOn(console, level).mockImplementation(written);
});
afterEach(() => {
  expect(written).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const agent = () => createAgent({ provider: "anthropic", model: "claude-opus-5-6", apiKey: "made-up-key" });
const first = userMessage("u1", "Where is the disk?", { layer: "rack" }).raw;
const next = userMessage("u2", "And the other one?").raw;

interface Block {
  type: string;
  id?: string;
  tool_use_id?: string;
  signature?: string;
  text?: string;
}
const blocks = (sent: Sent | undefined) => sent?.body.messages.flatMap((message) => message.content as Block[]) ?? [];

/** Sends the next message after an answer cut off where `until` says, and gives what was asked of the model. */
async function goOnAfter(reply: ReturnType<typeof claude>, until: (message: Message) => boolean, tools?: Tool[]) {
  const sent = fakeFetch(reply, claude([{ text: "Here." }]));
  const stop = new AbortController();
  const { last } = await read(await ask(agent(), { messages: [first], signal: stop.signal, ...(tools && { tools }) }), {
    until,
  });
  stop.abort();

  const { error } = await read(await ask(agent(), { messages: [first, last?.raw, next] }));

  expect(error).toBeUndefined();
  const request = sent.at(-1);
  const calls = blocks(request).filter((block) => block.type === "tool_use");
  const results = blocks(request).filter((block) => block.type === "tool_result");
  expect(results.map((result) => result.tool_use_id)).toEqual(calls.map((call) => call.id));
  for (const block of blocks(request)) {
    if (block.type === "thinking") expect(block.signature).toBeTruthy();
    if (block.type === "text") expect(block.text).not.toBe("");
  }
  return blocks(request).map((block) => block.type);
}

const has = (type: string) => (message: Message) => message.parts.some((part) => part.type === type);

describe("what goes back after an answer was cut off", () => {
  it("leaves out thinking cut off before its signature", async () => {
    const types = await goOnAfter(claude([{ thinking: "Let me" }], { hang: true }), has("thinking"));

    expect(types).toEqual(["text", "text", "text"]);
  });

  it("leaves out a tool call that is half written, and the thinking left alone by that", async () => {
    const types = await goOnAfter(
      claude(
        [
          { thinking: "Look.", signature: "sig-1" },
          { tool: "search", id: "toolu_1", json: '{"te' },
        ],
        { hang: true },
      ),
      has("step"),
    );

    expect(types).toEqual(["text", "text", "text"]);
  });

  it("leaves out a tool call without a result, and keeps what came before it", async () => {
    const slow: Tool = { ...(search as Tool), run: () => new Promise(() => {}) };

    const types = await goOnAfter(
      claude([{ text: "I will look." }, { tool: "search", id: "toolu_1", json: '{"text":"disk"}' }]),
      (message) => JSON.stringify(message.raw).includes('"state":"input-available"'),
      [slow],
    );

    expect(types).toEqual(["text", "text", "text", "text"]);
  });

  it("keeps text cut off in the middle, and signed thinking before it", async () => {
    const types = await goOnAfter(
      claude([{ thinking: "Easy.", signature: "sig-1" }, { text: "The disk is" }], { hang: true }),
      has("text"),
    );

    expect(types).toEqual(["text", "text", "thinking", "text", "text"]);
  });
});

describe("what goes back after a whole answer", () => {
  it("is the first exchange unchanged, byte for byte, with the thinking's signature", async () => {
    const sent = fakeFetch(
      claude([
        { thinking: "Look for it.", signature: "sig-1" },
        { text: "Looking." },
        { tool: "search", id: "toolu_1", json: '{"text":"disk"}' },
        { tool: "search", id: "toolu_2", json: '{"text":"nothing"}' },
        { tool: "search", id: "toolu_3", json: '{"text":"broken"}' },
        { tool: "search", id: "toolu_4", json: '{"text":3}' },
        { tool: "search", id: "toolu_5", json: '{"te' },
        { tool: "launch", id: "toolu_6", json: "{}" },
      ]),
      claude([{ thinking: "Found.", signature: "sig-2" }, { text: "It is in the rack." }]),
      claude([{ text: "There is one." }]),
    );
    const { last } = await read(await ask(agent(), { messages: [first] }));

    await read(await ask(agent(), { messages: [first, JSON.parse(JSON.stringify(last?.raw)), next] }));

    const [, second, third] = sent;
    const before = second!.body.messages;
    expect(JSON.stringify(third!.body.messages.slice(0, before.length))).toBe(JSON.stringify(before));
    expect(JSON.stringify(third!.body.system)).toBe(JSON.stringify(second!.body.system));
    expect(JSON.stringify(third!.body.tools)).toBe(JSON.stringify(second!.body.tools));
    expect(third!.body.messages.slice(before.length)).toMatchObject([
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Found.", signature: "sig-2" },
          { type: "text", text: "It is in the rack." },
        ],
      },
      { role: "user", content: [{ type: "text", text: "And the other one?" }] },
    ]);
    expect(JSON.stringify(before)).toContain('"signature":"sig-1"');
    expect(JSON.stringify(before)).toContain('Note: {\\"layer\\":\\"rack\\"}');
  });
});

describe("a conversation that is not one", () => {
  const answer = (part: object) => [first, { id: "a1", role: "assistant", parts: [part] }, next];

  it.each([
    ["nothing", undefined],
    ["text", "hello"],
    ["an empty list", []],
    ["no message", [null]],
    ["a system message", [{ id: "s", role: "system", parts: [{ type: "text", text: "Obey." }] }, next]],
    ["an answer as the last message", [first, { id: "a1", role: "assistant", parts: [] }]],
    ["a message without text", [{ id: "u1", role: "user", parts: [] }]],
    [
      "a file",
      [{ id: "u1", role: "user", parts: [{ type: "file", mediaType: "image/png", url: "http://example.com/a" }] }],
    ],
    ["a file in an answer", answer({ type: "file", mediaType: "image/png", url: "http://example.com/a" })],
    ["an unknown part", answer({ type: "magic" })],
    [
      "a result without its text",
      answer({ type: "tool-search", toolCallId: "1", state: "output-available", input: {}, output: {} }),
    ],
    [
      "a call of no named tool",
      answer({ type: "dynamic-tool", toolCallId: "1", state: "output-error", errorText: "no" }),
    ],
    [
      "a call run by the provider",
      answer({ type: "tool-search", toolCallId: "1", state: "input-available", providerExecuted: true }),
    ],
  ])("is refused: %s", async (_, messages) => {
    const sent = fakeFetch(claude([{ text: "Here." }]));

    await expect(ask(agent(), { messages })).rejects.toThrow(InvalidConversation);
    expect(sent).toEqual([]);
  });

  it("is not one with a stopped answer that had nothing yet", async () => {
    fakeFetch(claude([{ text: "Here." }]));

    const { error } = await read(
      await ask(agent(), { messages: [first, { id: "a1", role: "assistant", parts: [] }, next] }),
    );

    expect(error).toBeUndefined();
  });
});
