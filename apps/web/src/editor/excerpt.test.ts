import { describe, expect, it } from "vitest";
import { excerpt } from "./excerpt.ts";

/** The text with what matched in brackets. */
const shown = (text: string, query: string) =>
  excerpt(text, query)
    .map((part) => (part.hit ? `[${part.text}]` : part.text))
    .join("");

describe("showing where the text matched", () => {
  it("marks what matched", () => {
    expect(shown("Web server", "serv web")).toBe("[Web] [serv]er");
    expect(shown("Web server", "none")).toBe("Web server");
  });

  it("starts near a match that is far along, so that it is not cut off", () => {
    const text = `${"a ".repeat(40)}needle and the rest`;

    expect(shown(text, "needle")).toBe(`…${"a ".repeat(7)}[needle] and the rest`);
  });

  it("starts at a whole word where there is one near", () => {
    expect(shown("where the spare cable is kept: the quince drawer", "quince")).toBe("…is kept: the [quince] drawer");
  });

  it("is one line, and no longer than there is ever room for", () => {
    expect(shown("one\n\ntwo", "two")).toBe("one [two]");
    expect(shown(`needle ${"a".repeat(10_000)}`, "needle").length).toBeLessThan(200);
  });

  it("does not split a character in two", () => {
    expect(shown(`${"😀".repeat(30)}x needle`, "needle")).toMatch(/^…(😀)+x \[needle\]$/u);
  });
});
