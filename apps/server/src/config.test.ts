import { describe, expect, it } from "vitest";
import { readConfig } from "./config.ts";

const env = { DATABASE_URL: "postgres://db/strata", ALLOWED_HOSTS: "strata.example, localhost:8080" };

describe("readConfig", () => {
  it("reads the settings, listening on 8080 unless told otherwise", () => {
    expect(readConfig(env)).toEqual({
      databaseUrl: "postgres://db/strata",
      allowedHosts: ["strata.example", "localhost:8080"],
      port: 8080,
    });
    expect(readConfig({ ...env, PORT: "9000" }).port).toBe(9000);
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
