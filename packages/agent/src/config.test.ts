import { describe, expect, it } from "vitest";
import { readAgentConfig } from "./index.ts";

const KEY = "sk-made-up-key-123";

describe("readAgentConfig", () => {
  it("gives null when no provider is set", () => {
    expect(readAgentConfig({})).toBeNull();
    expect(readAgentConfig({ AGENT_PROVIDER: "", AGENT_API_KEY: KEY })).toBeNull();
  });

  it("uses claude-opus-5-6 with anthropic unless told otherwise", () => {
    expect(readAgentConfig({ AGENT_PROVIDER: "anthropic", AGENT_API_KEY: KEY })).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-6",
      apiKey: KEY,
    });
    expect(
      readAgentConfig({ AGENT_PROVIDER: "anthropic", AGENT_API_KEY: KEY, AGENT_MODEL: "other-model" })?.model,
    ).toBe("other-model");
  });

  it("takes an openai-compatible server without a key", () => {
    const env = {
      AGENT_PROVIDER: "openai-compatible",
      AGENT_MODEL: "small",
      AGENT_BASE_URL: "http://models.example:8000/v1",
    };
    expect(readAgentConfig(env)).toEqual({
      provider: "openai-compatible",
      model: "small",
      baseUrl: env.AGENT_BASE_URL,
    });
  });

  it.each([
    ["AGENT_PROVIDER", { AGENT_PROVIDER: "hal", AGENT_API_KEY: KEY }],
    ["AGENT_API_KEY", { AGENT_PROVIDER: "anthropic" }],
    ["AGENT_BASE_URL", { AGENT_PROVIDER: "openai-compatible", AGENT_MODEL: "small", AGENT_API_KEY: KEY }],
    ["AGENT_MODEL", { AGENT_PROVIDER: "openai-compatible", AGENT_BASE_URL: "http://models.example/v1" }],
    ["AGENT_BASE_URL", { AGENT_PROVIDER: "openai-compatible", AGENT_MODEL: "small", AGENT_BASE_URL: "models.example" }],
    ["AGENT_BASE_URL", { AGENT_PROVIDER: "anthropic", AGENT_API_KEY: KEY, AGENT_BASE_URL: "ftp://models.example" }],
  ])("names %s when it is missing or wrong, without quoting the key", (name, env) => {
    let message = "";
    try {
      readAgentConfig(env);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(name);
    expect(message).not.toContain(KEY);
  });

  it("does not quote a key that was put in the wrong setting", () => {
    expect(() => readAgentConfig({ AGENT_PROVIDER: KEY })).toThrow(/^(?!.*sk-made-up).*AGENT_PROVIDER/);
  });
});
