// The one place that knows which providers there are, and what only one of them has.
import { createAnthropic } from "@ai-sdk/anthropic";
import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel, SystemModelMessage } from "ai";
import type { AgentConfig } from "./config.ts";
import type { Agent } from "./converse.ts";

/** A language model and how it is to be asked. */
export interface Setup {
  model: LanguageModel;
  about: Agent["about"];
  /** Settings of the whole request. */
  providerOptions?: SystemModelMessage["providerOptions"];
  /** Settings of the system text. */
  instructionOptions?: SystemModelMessage["providerOptions"];
}

const ANTHROPIC_ADDRESS = "https://api.anthropic.com/v1";
const CACHE = { type: "ephemeral" } as const;

export function setupFor(config: AgentConfig): Setup {
  const { provider, model, apiKey, baseUrl } = config;
  if (provider === "openai-compatible") {
    const server = createOpenAICompatible({
      name: "openai-compatible",
      baseURL: baseUrl!,
      includeUsage: true,
      ...(apiKey && { apiKey }),
    });
    return { model: server(model), about: { model, sentTo: new URL(baseUrl!).host, keyed: apiKey !== undefined } };
  }

  // The address is always given, so that ANTHROPIC_BASE_URL cannot send a conversation somewhere that is not said.
  const anthropic = createAnthropic({ apiKey: apiKey!, baseURL: baseUrl ?? ANTHROPIC_ADDRESS });
  const options = {
    // Thinking is left out of answers unless a summary is asked for.
    thinking: { type: "adaptive", display: "summarized" },
    effort: "medium",
    // A breakpoint on the newest message, which Anthropic moves along by itself. The messages stay the same bytes.
    cacheControl: CACHE,
  } satisfies AnthropicLanguageModelOptions;
  return {
    model: anthropic(model),
    about: { model, sentTo: baseUrl ? new URL(baseUrl).host : "Anthropic", keyed: apiKey !== undefined },
    providerOptions: { anthropic: options },
    instructionOptions: { anthropic: { cacheControl: CACHE } },
  };
}
