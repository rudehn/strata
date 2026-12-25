import { describe, expect, it, vi } from "vitest";
import type { AnswerFailed, Failure } from "./client.ts";
import { claude, fakeFetch, openai, status } from "./fakeProviders.ts";
import { createAgent } from "./index.ts";
import type { AgentConfig } from "./index.ts";
import { ask, expectSilence, read } from "./testSupport.ts";

expectSilence();

const agents: Record<"anthropic" | "openai-compatible", AgentConfig> = {
  anthropic: { provider: "anthropic", model: "claude-opus-5-6", apiKey: "made-up-key" },
  "openai-compatible": { provider: "openai-compatible", model: "small", baseUrl: "http://models.example/v1" },
};

async function failing(provider: keyof typeof agents): Promise<Failure | undefined> {
  const failures: Failure[] = [];
  const { error } = await read(await ask(createAgent(agents[provider]), { failures }));
  const failure = (error as AnswerFailed | undefined)?.failure;
  expect(failures).toEqual(failure ? [failure] : []);
  return failure;
}

const claudeSays = (type: string, message: string) => ({ type: "error", error: { type, message } });
const serverSays = (message: string, code?: string) => ({ error: { message, type: "error", ...(code && { code }) } });

describe("what went wrong", () => {
  it.each([
    [401, claudeSays("authentication_error", "invalid x-api-key"), "key"],
    [403, claudeSays("permission_error", "not allowed"), "key"],
    [402, claudeSays("billing_error", "payment required"), "credit"],
    [400, claudeSays("invalid_request_error", "Your credit balance is too low to access the Anthropic API."), "credit"],
    [429, claudeSays("rate_limit_error", "slow down"), "busy"],
    [529, claudeSays("overloaded_error", "Overloaded"), "busy"],
    [503, claudeSays("api_error", "unavailable"), "busy"],
    [
      400,
      claudeSays(
        "invalid_request_error",
        "You have reached your specified API usage limits. You will regain access on 2030-01-01.",
      ),
      "credit",
    ],
    [400, claudeSays("invalid_request_error", "You have reached your specified workspace API usage limits."), "credit"],
    [
      429,
      {
        type: "error",
        error: {
          type: "rate_limit_error",
          message: "You have reached your API usage limits.",
          details: { error_code: "enforced_spend_limit_reached" },
        },
      },
      "credit",
    ],
    [413, claudeSays("request_too_large", "Request exceeds the maximum size"), "too-long"],
    [400, claudeSays("invalid_request_error", "prompt is too long: 1000001 tokens > 1000000 maximum"), "too-long"],
    [404, claudeSays("not_found_error", "model: no-such-model"), "no-model"],
    [500, claudeSays("api_error", "Internal server error"), "failed"],
    [502, "<html>bad gateway</html>", "unreachable"],
  ])("is told from Anthropic's status %i", async (code, body, kind) => {
    fakeFetch(status(code, body));

    expect(await failing("anthropic")).toEqual({ kind, code });
  });

  it.each([
    [401, serverSays("Incorrect API key provided", "invalid_api_key"), "key"],
    [429, serverSays("You exceeded your current quota", "insufficient_quota"), "credit"],
    [429, serverSays("Rate limit reached"), "busy"],
    [400, serverSays("This model's maximum context length is 8192 tokens.", "context_length_exceeded"), "too-long"],
    [400, serverSays("This model's maximum context length is 8192 tokens."), "too-long"],
    [400, serverSays("Rejected by the safety system", "content_policy_violation"), "refused"],
    [500, serverSays("boom"), "failed"],
    [503, serverSays("loading model"), "busy"],
  ])("is told from an OpenAI-compatible server's status %i", async (code, body, kind) => {
    fakeFetch(status(code, body));

    expect(await failing("openai-compatible")).toEqual({ kind, code });
  });

  it.each(["anthropic", "openai-compatible"] as const)(
    "is unreachable when %s cannot be connected to",
    async (provider) => {
      vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") })));

      expect(await failing(provider)).toEqual({ kind: "unreachable" });
    },
    20_000,
  );

  it.each([
    ["overloaded_error", "busy"],
    ["rate_limit_error", "busy"],
    ["api_error", "failed"],
  ])("is told from Anthropic's %s in the middle of an answer", async (type, kind) => {
    fakeFetch(claude([{ text: "Half" }], { error: { type, message: "made-up" } }));

    expect((await failing("anthropic"))?.kind).toBe(kind);
  });

  it.each([
    [{ message: "maximum context length is 8192", type: "invalid_request_error" }, "too-long"],
    [{ message: "quota", type: "insufficient_quota", code: "insufficient_quota" }, "credit"],
    [{ message: "boom", type: "server_error", code: 500 }, "failed"],
  ])("is told from an OpenAI-compatible server's error in the middle of an answer", async (error, kind) => {
    fakeFetch(openai([{ content: "Half" }], { error }));

    expect((await failing("openai-compatible"))?.kind).toBe(kind);
  });

  it.each(["anthropic", "openai-compatible"] as const)("is tried once more, and no more, by %s", async (provider) => {
    const sent = fakeFetch(status(529, claudeSays("overloaded_error", "Overloaded")));

    await failing(provider);

    expect(sent).toHaveLength(2);
  });

  it.each([
    ["anthropic", claude([{ text: "Half" }], { ending: "drop" })],
    ["openai-compatible", openai([{ content: "Half" }], { ending: "drop" })],
  ] as const)("is a cut off answer when %s's connection is lost in the middle of it", async (provider, reply) => {
    fakeFetch(reply);

    expect(await failing(provider)).toEqual({ kind: "failed", code: "cut-off" });
  });

  it("is a refusal when the answer ends as one", async () => {
    fakeFetch(openai([{ content: "No." }], { finish: "content_filter" }));

    expect(await failing("openai-compatible")).toEqual({ kind: "refused" });
  });
});
