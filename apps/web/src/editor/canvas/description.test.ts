import type { GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { descriptionOf, heightFor, linesThatFit } from "./description.ts";

describe("linesThatFit", () => {
  it("shows nothing on a card of the default height, with or without a row under the name", () => {
    expect(linesThatFit(64, 1, false)).toBe(0);
    expect(linesThatFit(64, 1, true)).toBe(0);
    // A root font set small leaves room there, which a card of the default height still does not use.
    expect(linesThatFit(64, 1, false, 12)).toBe(0);
  });

  it("gives whole lines only, at the heights that hold them", () => {
    const at = (row: boolean) => [1, 2, 3, 4, 5].map((lines) => heightFor(lines, 1, row));
    expect(at(true)).toEqual([82, 98, 114, 130, 146]);
    expect(at(false)).toEqual([66, 82, 98, 114, 130]);
    for (let lines = 1; lines <= 5; lines++) {
      expect(linesThatFit(heightFor(lines, 1, true), 1, true)).toBe(lines);
      expect(linesThatFit(heightFor(lines, 1, true) - 1, 1, true)).toBe(lines - 1);
    }
  });

  it("takes a second line of the name from the room", () => {
    expect(heightFor(1, 2, true)).toBe(100);
    expect(linesThatFit(99, 2, true)).toBe(0);
    expect(linesThatFit(146, 2, true)).toBe(3);
  });

  it("shows more than five on a card made taller", () => {
    expect(linesThatFit(300, 1, true)).toBe(14);
  });

  it("follows the root font's size", () => {
    expect(heightFor(1, 1, true, 20)).toBe(102);
    expect(linesThatFit(101, 1, true, 20)).toBe(0);
  });
});

describe("descriptionOf", () => {
  it("reads line breaks as spaces", () => {
    const node = { description: "  One.\nTwo.\r\n\r\nThree.  " } as GraphNode;
    expect(descriptionOf(node)).toBe("One. Two. Three.");
  });
});
