export interface AgentConfig {
  provider: "anthropic" | "openai-compatible";
  model: string;
  apiKey?: string;
  baseUrl?: string;
}

const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-6";

const isWebAddress = (address: string) => ["http:", "https:"].includes(URL.parse(address)?.protocol ?? "");

/** null when AGENT_PROVIDER is not set. Throws an Error naming the setting that is missing or wrong. */
export function readAgentConfig(env: Record<string, string | undefined>): AgentConfig | null {
  const provider = env.AGENT_PROVIDER;
  if (!provider) return null;
  // No message quotes a setting's value: a key can end up in the wrong one, and an address can carry one.
  if (provider !== "anthropic" && provider !== "openai-compatible") {
    throw new Error("Set AGENT_PROVIDER to anthropic or openai-compatible, or leave it unset for no chat.");
  }

  const apiKey = env.AGENT_API_KEY || undefined;
  const baseUrl = env.AGENT_BASE_URL || undefined;
  const model = env.AGENT_MODEL || (provider === "anthropic" ? DEFAULT_ANTHROPIC_MODEL : undefined);
  if (provider === "anthropic" && !apiKey) throw new Error("Set AGENT_API_KEY to the key for Anthropic.");
  if (provider === "openai-compatible" && !baseUrl) {
    throw new Error("Set AGENT_BASE_URL to the address of the OpenAI-compatible server.");
  }
  if (baseUrl && !isWebAddress(baseUrl)) throw new Error("Set AGENT_BASE_URL to an http or https address.");
  if (!model) throw new Error("Set AGENT_MODEL to the language model's name.");

  return { provider, model, ...(apiKey && { apiKey }), ...(baseUrl && { baseUrl }) };
}
