import { describe, expect, it } from "vitest";
import { textWidth } from "./widths.ts";

describe("the width of a text", () => {
  // What Chromium measures of these in 12 px IBM Plex Sans.
  it.each([
    ["depends on", 63.1],
    ["Ethernet ×12", 71.1],
    ["to Home Assistant", 98.5],
    ["Wi-Fi ×6, cable", 80.8],
  ])("of %s is what the font draws, or nearly", (text, drawn) => {
    expect(Math.abs(textWidth(text) - drawn)).toBeLessThan(2);
  });

  it("takes a sensible width for a character it has no width of", () => {
    expect(textWidth("Ω")).toBeCloseTo(6.6);
    expect(textWidth("家")).toBe(12);
  });

  it("counts nothing for what is not drawn on its own", () => {
    expect(textWidth("a\u2068\u2069\u0301")).toBe(textWidth("a"));
  });
});
