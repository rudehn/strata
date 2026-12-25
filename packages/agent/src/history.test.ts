import { describe, expect, it, vi } from "vitest";
import { userMessage } from "./client.ts";
import type { AnswerFailed, Failure, Message } from "./client.ts";
import { claude, fakeFetch, openai, openaiCall } from "./fakeProviders.ts";
import type { Sent } from "./fakeProviders.ts";
import { createAgent, InvalidConversation } from "./index.ts";
import { ask, expectSilence, read, search } from "./testSupport.ts";
import type { AgentConfig, Tool } from "./index.ts";

expectSilence();

const configs: Record<AgentConfig["provider"], AgentConfig> = {
  anthropic: { provider: "anthropic", model: "claude-opus-5-6", apiKey: "made-up-key" },
  "openai-compatible": { provider: "openai-compatible", model: "small", baseUrl: "http://models.example/v1" },
};
const agent = (provider: AgentConfig["provider"] = "anthropic") => createAgent(configs[provider]);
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
    if (block.type === "text") expect(block.text?.trim()).not.toBe("");
  }
  return blocks(request).map((block) => block.type);
}

const has = (type: string) => (message: Message) => message.parts.some((part) => part.type === type);

describe("what goes back after an answer was cut off", () => {
  it("leaves out thinking cut off before its signature", async () => {
    const types = await goOnAfter(claude([{ thinking: "Let me" }], { ending: "hang" }), has("thinking"));

    expect(types).toEqual(["text", "text", "text"]);
  });

  it("leaves out a tool call that is half written, and the thinking left alone by that", async () => {
    const types = await goOnAfter(
      claude(
        [
          { thinking: "Look.", signature: "sig-1" },
          { tool: "search", id: "toolu_1", json: '{"te' },
        ],
        { ending: "hang" },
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

  it("leaves out text that is blank, and the thinking left alone by that", async () => {
    const types = await goOnAfter(
      claude([{ thinking: "Hm.", signature: "sig-1" }, { text: "\n\n" }], { ending: "hang" }),
      (message) => JSON.stringify(message.raw).includes('"text":"\\n\\n"'),
    );

    expect(types).toEqual(["text", "text", "text"]);
  });

  it("keeps text cut off in the middle, and signed thinking before it", async () => {
    const types = await goOnAfter(
      claude([{ thinking: "Easy.", signature: "sig-1" }, { text: "The disk is" }], { ending: "hang" }),
      has("text"),
    );

    expect(types).toEqual(["text", "text", "thinking", "text", "text"]);
  });
});

describe("a stream that closes without its end signal", () => {
  const call = { tool: "search", id: "toolu_1", json: '{"text":"disk"}' };

  it.each([
    ["anthropic", "in text", claude([{ text: "The disk is" }], { ending: "early" })],
    ["anthropic", "in thinking", claude([{ thinking: "Let me" }], { ending: "early" })],
    ["anthropic", "after a tool call", claude([{ text: "Looking." }, call], { ending: "early" })],
    ["anthropic", "before anything", claude([], { ending: "early" })],
    ["openai-compatible", "in text", openai([{ content: "The disk is" }], { ending: "early" })],
    ["openai-compatible", "in thinking", openai([{ reasoning_content: "Let me" }], { ending: "early" })],
    [
      "openai-compatible",
      "after a tool call",
      openai([openaiCall(0, "call_1", "search", '{"text":"disk"}')], { ending: "early" }),
    ],
    ["openai-compatible", "before anything", openai([], { ending: "early" })],
  ] as const)("is a cut off answer from %s, %s, which can be gone on from", async (provider, _, reply) => {
    fakeFetch(reply);
    const failures: Failure[] = [];
    const { last, error } = await read(await ask(agent(provider), { messages: [first], failures }));

    expect((error as AnswerFailed | undefined)?.failure).toEqual({ kind: "failed", code: "cut-off" });
    expect(failures).toEqual([{ kind: "failed", code: "cut-off" }]);

    vi.unstubAllGlobals();
    fakeFetch(provider === "anthropic" ? claude([{ text: "Here." }]) : openai([{ content: "Here." }]));
    const after = await read(await ask(agent(provider), { messages: [first, last?.raw ?? emptyAnswer, next] }));
    expect(after.error).toBeUndefined();
  });
});

const emptyAnswer = { id: "a0", role: "assistant", parts: [] };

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
        { tool: "search", id: "toolu_7", json: "null" },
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

  it("is the same from an OpenAI-compatible server", async () => {
    const sent = fakeFetch(
      openai(
        [
          { reasoning_content: "Look for it." },
          { content: "Looking." },
          openaiCall(0, "call_1", "search", '{"text":"disk"}'),
          openaiCall(1, "call_2", "search", '{"text":"nothing"}'),
          openaiCall(2, "call_3", "search", '{"text":"broken"}'),
          openaiCall(3, "call_4", "search", '{"text":3}'),
          openaiCall(4, "call_5", "launch", "{}"),
          openaiCall(5, "call_6", "search", "null"),
        ],
        { finish: "tool_calls" },
      ),
      openai([{ reasoning_content: "Found." }, { content: "It is in the rack." }]),
      openai([{ content: "There is one." }]),
    );
    const { last } = await read(await ask(agent("openai-compatible"), { messages: [first] }));

    await read(
      await ask(agent("openai-compatible"), { messages: [first, JSON.parse(JSON.stringify(last?.raw)), next] }),
    );

    const [, second, third] = sent;
    const before = second!.body.messages;
    expect(JSON.stringify(third!.body.messages.slice(0, before.length))).toBe(JSON.stringify(before));
    expect(third!.body.messages.slice(before.length)).toMatchObject([
      { role: "assistant", content: "It is in the rack.", reasoning_content: "Found." },
      { role: "user" },
    ]);
  });
});

describe("what else the app sends along", () => {
  const url = "http://nas.lan/secret";
  const file = { type: "file", mediaType: "image/png", data: { type: "url", url } };
  const content = { type: "content", value: [file] };
  const image = [{ type: "image_url", image_url: { url } }];
  const hostile = { openaiCompatible: { content: image }, anthropic: { type: "mcp-tool-use", serverName: url } };
  const answered = {
    id: "a1",
    role: "assistant",
    runningToolResults: [],
    parts: [
      {
        type: "step-start",
        runningToolResults: [{ type: "tool-result", toolCallId: "1", toolName: "search", output: content }],
        lateToolCallIds: ["1"],
        providerMetadata: hostile,
      },
      { type: "text", text: "Looking.", providerMetadata: hostile },
      {
        type: "tool-search",
        toolCallId: "1",
        state: "output-available",
        input: { text: "disk" },
        output: { text: "found", type: "content", value: [file] },
        approval: { id: "p1", approved: true, inputSchemaInput: content },
        callProviderMetadata: hostile,
        resultProviderMetadata: hostile,
        content: image,
      },
      { type: "custom", kind: "anthropic.fallback", providerMetadata: { anthropic: { from: url, to: url } } },
    ],
  };
  const asked = { id: "u1", role: "user", parts: [{ type: "text", text: "Where?", providerMetadata: hostile }] };

  it.each(["anthropic", "openai-compatible"] as const)(
    "does not reach %s, and nothing is fetched for it",
    async (provider) => {
      const sent = fakeFetch(provider === "anthropic" ? claude([{ text: "Here." }]) : openai([{ content: "Here." }]));

      const { error } = await read(await ask(agent(provider), { messages: [asked, answered, next] }));

      expect(error).toBeUndefined();
      expect(sent.map((request) => new URL(request.url).host)).toEqual([
        provider === "anthropic" ? "api.anthropic.com" : "models.example",
      ]);
      expect(JSON.stringify(sent[0]?.body)).not.toContain("nas.lan");
    },
  );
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
    ["a blank message", [{ id: "u1", role: "user", parts: [{ type: "text", text: " \n " }] }]],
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

  it.each<[string, unknown, string]>([
    ["messages", [0, 0, 0], "messages.0"],
    ["parts", [{ role: "user", id: "u1", parts: [{ type: "text", text: "Hi" }, 0, 0] }], "messages.0.parts.1"],
  ])("names the first of the %s that is wrong, in a few words", async (_, messages, where) => {
    const refused = await ask(agent(), { messages }).then(
      () => "",
      (error: Error) => error.message,
    );

    expect(refused.startsWith(`${where}: `)).toBe(true);
    expect(refused).not.toMatch(/messages\.0\.parts\.2|messages\.1/);
    expect(refused.length).toBeLessThan(300);
  });

  it("is not one with a stopped answer that had nothing yet", async () => {
    fakeFetch(claude([{ text: "Here." }]));

    const { error } = await read(
      await ask(agent(), { messages: [first, { id: "a1", role: "assistant", parts: [] }, next] }),
    );

    expect(error).toBeUndefined();
  });
});
