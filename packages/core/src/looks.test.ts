import { describe, expect, it } from "vitest";
import { edge } from "./testFixtures.ts";
import { lineLook, lookOf, PLAIN, rankTypes } from "./index.ts";
import type { GraphEdge } from "./index.ts";

let made = 0;
const some = (count: number, type: string, fields: Partial<GraphEdge> = {}): GraphEdge[] =>
  Array.from({ length: count }, () => edge(++made, 1, 2, { type, ...fields }));

const ranksOf = (edges: GraphEdge[]) => new Map(rankTypes(edges).map((rank) => [rank.type, rank]));

describe("rankTypes", () => {
  it("gives the five most used types a look each, in order, and the rest none", () => {
    const edges = ["f", "e", "d", "c", "b", "a"].flatMap((type, at) => some(at + 1, type));

    expect(rankTypes(edges)).toEqual([
      { type: "a", count: 6, look: { color: "teal", pattern: "solid" } },
      { type: "b", count: 5, look: { color: "orange", pattern: "dashed" } },
      { type: "c", count: 4, look: { color: "violet", pattern: "dotted" } },
      { type: "d", count: 3, look: { color: "pink", pattern: "dash-dot" } },
      { type: "e", count: 2, look: { color: "amber", pattern: "long-dashed" } },
      { type: "f", count: 1, look: PLAIN },
    ]);
  });

  it("leaves a type that has no other beside it plain", () => {
    expect(rankTypes(some(3, "power"))).toEqual([{ type: "power", count: 3, look: { color: "gray", pattern: "solid" } }]);
  });

  it("ranks types used as often by name", () => {
    const edges = [...some(2, "wifi"), ...some(2, "cable"), ...some(2, "power")];

    expect(rankTypes(edges).map((rank) => rank.type)).toEqual(["cable", "power", "wifi"]);
  });

  it("puts connections without a type last, and never gives them a look", () => {
    const edges = [...some(9, ""), ...some(2, "cable"), ...some(1, "power")];

    expect(rankTypes(edges)).toEqual([
      { type: "cable", count: 2, look: { color: "teal", pattern: "solid" } },
      { type: "power", count: 1, look: { color: "orange", pattern: "dashed" } },
      { type: "", count: 9, look: PLAIN },
    ]);
  });

  it("orders equally used types by name, numbers by their size and whatever the case", () => {
    const names = ["type 10", "Zebra", "apple", "type 2"];

    expect(rankTypes(names.flatMap((name) => some(1, name))).map((rank) => rank.type)).toEqual([
      "apple",
      "type 2",
      "type 10",
      "Zebra",
    ]);
  });

  it("gives names that a reader takes for one the same order wherever it is worked out", () => {
    const edges = [...some(1, "type 1"), ...some(1, "type 01")];

    for (const given of [edges, edges.toReversed()]) {
      expect(rankTypes(given).map((rank) => rank.type)).toEqual(["type 01", "type 1"]);
    }
  });

  it("does not count having no type as a second type", () => {
    const edges = [...some(2, "cable"), ...some(1, "")];

    expect(rankTypes(edges).map((rank) => rank.look)).toEqual([PLAIN, PLAIN]);
  });

  it("finds nothing in a model without connections", () => {
    expect(rankTypes([])).toEqual([]);
  });
});

describe("lookOf", () => {
  const edges = [...some(2, "cable"), ...some(1, "power")];
  const ranks = ranksOf(edges);

  it("goes by the type where nothing is chosen", () => {
    expect(lookOf(edges[2]!, ranks)).toEqual({ color: "orange", pattern: "dashed" });
  });

  it("keeps the type's pattern under a chosen color, and its color under a chosen pattern", () => {
    expect(lookOf({ ...edges[2]!, color: "red" }, ranks)).toEqual({ color: "red", pattern: "dashed" });
    expect(lookOf({ ...edges[2]!, pattern: "dotted" }, ranks)).toEqual({ color: "orange", pattern: "dotted" });
  });

  it("is plain for a type that is not ranked", () => {
    expect(lookOf(some(1, "new")[0]!, ranks)).toEqual(PLAIN);
  });
});

describe("lineLook", () => {
  const cables = some(6, "cable");
  const power = some(2, "power");
  const ranks = ranksOf([...cables, ...power]);

  it("is the look its connections share", () => {
    expect(lineLook(power, ranks)).toEqual({ color: "orange", pattern: "dashed" });
  });

  it("is double when one of them looks different", () => {
    expect(lineLook([...cables.slice(1), { ...cables[0]!, color: "red" }], ranks)).toBe("double");
  });

  it("is double when they differ in type, even where they look the same", () => {
    const same = { color: "gray", pattern: "solid" } as const;

    expect(lineLook([{ ...cables[0]!, ...same }, { ...power[0]!, ...same }], ranks)).toBe("double");
    expect(lineLook([...some(1, "one"), ...some(1, "other")], ranks)).toBe("double");
  });

  it("takes a chosen look that is the automatic one as the same", () => {
    expect(lineLook([cables[0]!, { ...cables[1]!, color: "teal" }], ranks)).toEqual({ color: "teal", pattern: "solid" });
  });
});
