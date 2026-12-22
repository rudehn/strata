import { describe, expect, it } from "vitest";
import { asText, convert, parseValue } from "./PropertyValueInput.tsx";

const number = (text: string) => parseValue("number", text);

describe("a typed number", () => {
  it.each([
    ["42", 42],
    ["  42  ", 42],
    ["-3", -3],
    ["- 3", -3],
    ["−3", -3],
    ["+7", 7],
    ["3.25", 3.25],
    [".5", 0.5],
    ["5.", 5],
    ["1 234 567.5", 1_234_567.5],
    ["007", 7],
    ["1.50", 1.5],
    ["100", 100],
    ["1e3", 1000],
    ["1e+21", 1e21],
    ["0.1", 0.1],
    ["-0", 0],
  ])("reads %j", (text, value) => {
    expect(number(text)).toEqual({ value: { kind: "number", value } });
  });

  it.each([
    ["", /Enter a number/],
    ["abc", /not a number/],
    ["12abc", /not a number/],
    ["1,5", /point/],
    ["1,234", /point/],
    ["12 34", /not a number/],
    ["0x1F", /not a number/],
    ["Infinity", /not a number/],
    ["1e999", /too large/],
    ["1e-999", /more digits/],
    ["9007199254740993", /more digits/],
    ["0.1234567890123456789", /more digits/],
  ])("refuses %j and says why", (text, reason) => {
    expect(number(text)).toEqual({ error: expect.stringMatching(reason) as unknown });
  });
});

describe("other typed values", () => {
  it("keeps text as it is, spaces and all", () => {
    expect(parseValue("text", "  two\nlines ")).toEqual({ value: { kind: "text", value: "  two\nlines " } });
  });

  it("takes a real date only", () => {
    expect(parseValue("date", " 2026-02-28 ")).toEqual({ value: { kind: "date", value: "2026-02-28" } });
    expect(parseValue("date", "2026-02-30")).toHaveProperty("error");
    expect(parseValue("date", "28/02/2026")).toHaveProperty("error");
  });

  it("takes a link of the allowed schemes only, without the spaces a paste brings", () => {
    expect(parseValue("link", " https://example.com/a ")).toEqual({
      value: { kind: "link", value: "https://example.com/a" },
    });
    expect(parseValue("link", "javascript:alert(1)")).toEqual({ error: expect.stringMatching(/http/) as unknown });
    expect(parseValue("link", "example.com")).toHaveProperty("error");
  });
});

describe("changing the kind", () => {
  it("writes each kind as text", () => {
    expect(asText({ kind: "number", value: 5 })).toBe("5");
    expect(asText({ kind: "boolean", value: false })).toBe("no");
    expect(asText({ kind: "date", value: "2026-01-02" })).toBe("2026-01-02");
  });

  it("converts what reads as the new kind, and nothing that would be a guess", () => {
    expect(convert({ kind: "text", value: "12" }, "number")).toEqual({ value: { kind: "number", value: 12 } });
    expect(convert({ kind: "number", value: 12 }, "text")).toEqual({ value: { kind: "text", value: "12" } });
    expect(convert({ kind: "text", value: "Yes" }, "boolean")).toEqual({ value: { kind: "boolean", value: true } });
    expect(convert({ kind: "number", value: 1 }, "boolean")).toHaveProperty("error");
    expect(convert({ kind: "boolean", value: true }, "number")).toHaveProperty("error");
    expect(convert({ kind: "text", value: "soon" }, "date")).toHaveProperty("error");
  });
});
