import { describe, expect, it } from "vitest";
import { sameValue } from "./index.ts";

describe("sameValue", () => {
  it.each([
    [{ kind: "text", value: "a" }, { kind: "text", value: "a" }, true],
    [{ kind: "text", value: "1" }, { kind: "number", value: 1 }, false],
    [{ kind: "number", value: 1 }, { kind: "number", value: 2 }, false],
    [null, null, true],
    [null, { kind: "text", value: "" }, false],
    ["a", "a", true],
    ["a", "b", false],
  ])("compares %j with %j", (a, b, same) => {
    expect(sameValue(a, b)).toBe(same);
  });
});
