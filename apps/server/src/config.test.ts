import { describe, expect, it } from "vitest";
import { readConfig } from "./config.ts";

const env = { DATABASE_URL: "postgres://db/strata", ALLOWED_HOSTS: "strata.example, localhost:8080" };

describe("readConfig", () => {
  it("reads the settings, listening on 8080 unless told otherwise", () => {
    expect(readConfig(env)).toEqual({
      databaseUrl: "postgres://db/strata",
      allowedHosts: ["strata.example", "localhost:8080"],
      port: 8080,
      agent: null,
    });
    expect(readConfig({ ...env, PORT: "9000" }).port).toBe(9000);
  });

  it("reads the language model of the chat, if there is to be one", () => {
    const set = { AGENT_PROVIDER: "openai-compatible", AGENT_BASE_URL: "http://models.example/v1", AGENT_MODEL: "made-up" };

    expect(readConfig({ ...env, ...set }).agent).toEqual({
      provider: "openai-compatible",
      baseUrl: "http://models.example/v1",
      model: "made-up",
    });
    expect(() => readConfig({ ...env, AGENT_PROVIDER: "anthropic" })).toThrow("AGENT_API_KEY");
  });

  it.each([
    ["DATABASE_URL", { DATABASE_URL: undefined }],
    ["ALLOWED_HOSTS", { ALLOWED_HOSTS: undefined }],
    ["ALLOWED_HOSTS", { ALLOWED_HOSTS: " , " }],
    ["PORT", { PORT: "http" }],
    ["PORT", { PORT: "70000" }],
  ])("names %s when it is missing or wrong", (name, wrong) => {
    expect(() => readConfig({ ...env, ...wrong })).toThrow(name);
  });
});
