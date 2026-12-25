import { afterEach, describe, expect, it, vi } from "vitest";
import { userMessage } from "./client.ts";
import { claude, fakeFetch, openai } from "./fakeProviders.ts";
import { createAgent } from "./index.ts";
import type { AgentConfig } from "./index.ts";
import { ask, INSTRUCTIONS, read } from "./testSupport.ts";

afterEach(() => vi.unstubAllGlobals());

const anthropic: AgentConfig = { provider: "anthropic", model: "claude-opus-5-6", apiKey: "made-up-key" };
const local: AgentConfig = { provider: "openai-compatible", model: "small", baseUrl: "http://models.example:8000/v1" };

describe("about", () => {
  it.each([
    [anthropic, { model: "claude-opus-5-6", sentTo: "Anthropic", keyed: true }],
    [
      { ...anthropic, baseUrl: "https://gateway.example/v1" },
      { model: "claude-opus-5-6", sentTo: "gateway.example", keyed: true },
    ],
    [local, { model: "small", sentTo: "models.example:8000", keyed: false }],
  ] satisfies [AgentConfig, object][])("says who is asked and where", (config, about) => {
    expect(createAgent(config).about).toEqual(about);
  });
});

describe("the request to Anthropic", () => {
  it("asks for summarized adaptive thinking at medium effort, caching the system text and newest message", async () => {
    const sent = fakeFetch(claude([{ text: "Here." }]));

    const { last, error } = await read(await ask(createAgent(anthropic)));

    expect(error).toBeUndefined();
    expect(last?.parts).toEqual([{ type: "text", text: "Here." }]);
    expect(last?.tokens).toEqual({ in: 10, out: 5 });
    expect(sent[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(sent[0]?.headers.get("x-api-key")).toBe("made-up-key");
    expect(sent[0]?.body).toMatchObject({
      model: "claude-opus-5-6",
      // The SDK's default for this model: thinking that no longer fits the conversation is dropped, not refused.
      thinking: { type: "adaptive", display: "summarized", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: "medium" },
      system: [{ type: "text", text: INSTRUCTIONS, cache_control: { type: "ephemeral" } }],
      // Anthropic puts this breakpoint on the newest message by itself, and moves it with each round.
      cache_control: { type: "ephemeral" },
      stream: true,
    });
    for (const setting of ["temperature", "top_p", "top_k", "tool_choice.type.any"]) {
      expect(sent[0]?.body).not.toHaveProperty(setting);
    }
    expect(sent[0]?.body.tools).toMatchObject([{ name: "search", description: "Finds things by name." }]);
  });

  it("is ended when the signal stops the answer", async () => {
    const sent = fakeFetch(claude([{ text: "Half" }], { ending: "hang" }));
    const stop = new AbortController();

    await read(await ask(createAgent(anthropic), { signal: stop.signal }), {
      until: (message) => {
        if (message.parts.length > 0) stop.abort();
        return false;
      },
    });

    expect(sent[0]?.signal?.aborted).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("goes to the address that is set", async () => {
    const sent = fakeFetch(claude([{ text: "Here." }]));

    await read(await ask(createAgent({ ...anthropic, baseUrl: "https://gateway.example/v1" })));

    expect(sent[0]?.url).toBe("https://gateway.example/v1/messages");
  });
});

describe("the request to an OpenAI-compatible server", () => {
  it("needs no key, asks for token counts and passes reasoning on", async () => {
    const sent = fakeFetch(
      openai([{ reasoning_content: "Let me " }, { reasoning_content: "see." }, { content: "Here." }]),
    );

    const { last } = await read(await ask(createAgent(local)));

    expect(sent[0]?.url).toBe("http://models.example:8000/v1/chat/completions");
    expect(sent[0]?.headers.get("authorization")).toBeNull();
    expect(sent[0]?.body).toMatchObject({ model: "small", stream_options: { include_usage: true } });
    expect(last?.parts).toEqual([
      { type: "thinking", text: "Let me see.", done: true },
      { type: "text", text: "Here." },
    ]);
    expect(last?.tokens).toEqual({ in: 20, out: 4 });
  });

  it("sends a key that is set, and the reasoning of earlier answers back", async () => {
    const sent = fakeFetch(openai([{ reasoning: "Hm." }, { content: "Here." }]));
    const agent = createAgent({ ...local, apiKey: "made-up-key" });
    const { last } = await read(await ask(agent));

    await read(
      await ask(agent, {
        messages: [userMessage("u1", "Where is the disk?").raw, last?.raw, userMessage("u2", "And?").raw],
      }),
    );

    expect(sent[0]?.headers.get("authorization")).toBe("Bearer made-up-key");
    expect(sent[1]?.body.messages[2]).toMatchObject({ role: "assistant", content: "Here.", reasoning_content: "Hm." });
  });
});
