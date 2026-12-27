import { describe, expect, it } from "vitest";
import type { Point } from "@strata/core";
import { rowsOf } from "@strata/core/drawing";
import type { LayoutInput } from "./input.ts";
import { judge, scoreOf, WEIGHTS } from "./score.ts";

type Card = [id: string, x: number, y: number, size?: { width?: number; height?: number }];

/** A layer and its places, from its cards as they stand and its lines as pairs of ids. */
function layer(cards: Card[], lines: [string, string][] = [], outside: LayoutInput["outside"] = []) {
  const input: LayoutInput = {
    cards: cards.map(([id, , , size]) => ({ id, type: "", name: id, width: 184, height: 64, ...size })),
    lines: lines.map(([sourceId, targetId]) => ({ id: `${sourceId}>${targetId}`, sourceId, targetId })),
    outside,
    corner: { x: 0, y: 0 },
  };
  const places = new Map<string, Point>(cards.map(([id, x, y]) => [id, { x, y }]));
  return { input, places };
}

// Found by trying places: the lines from a are bent round the cards in their way, and so run across one another.
const SHARED: Card[] = [["a", 584, 344], ["b", 48, 72], ["c", 24, 224], ["d", 336, 304], ["e", 416, 112]];

const score = ({ input, places }: ReturnType<typeof layer>, turned?: number) => scoreOf(input, places, turned);

describe("the score of an arrangement", () => {
  it("is 0 for a layer of one card at 100%", () => {
    expect(score(layer([["a", 0, 0]]))).toBe(0);
  });

  it("counts 1 for each 50 px of the average line", () => {
    // From the border of one to 2 px short of the other: 214 px and 414 px.
    const cards: Card[] = [["a", 0, 0], ["b", 400, 0], ["c", 400, 200], ["d", 0, 200]];

    expect(score(layer([cards[0]!, cards[1]!], [["a", "b"]]))).toBeCloseTo(214 / 50);
    expect(score(layer(cards, [["a", "b"], ["d", "c"]]))).toBeCloseTo(214 / 50);
  });

  it("counts 2 for two lines that cross, once", () => {
    const lines: [string, string][] = [["a", "d"], ["b", "c"]];
    const crossed = layer([["a", 0, 0], ["b", 0, 200], ["c", 400, 0], ["d", 400, 200]], lines);
    // The second line is as long, and runs below the first.
    const apart = layer([["a", 0, 0], ["b", 0, 500], ["c", 400, 300], ["d", 400, 200]], lines);

    expect(score(crossed) - score(apart)).toBeCloseTo(2);
  });

  it("counts a crossing that falls right between two steps of both lines", () => {
    // Both are halfway where they meet, one 214 px long and the other 536.
    const cards: Card[] = [["a", 0, 0], ["b", 400, 0], ["c", 199, -300], ["d", 199, 302]];

    expect(score(layer(cards, [["a", "b"], ["c", "d"]]))).toBeCloseTo(2 + (214 + 536) / 2 / 50);
  });

  it("does not count lines that share a card as crossing", () => {
    const lines: [string, string][] = [["a", "b"], ["a", "c"]];
    const shared = layer(SHARED, lines);
    const alone = lines.map((line) => score(layer(SHARED, [line])));

    // Each line runs as it does alone, so without a crossing only the lengths are averaged.
    expect(score(shared)).toBeCloseTo((alone[0]! + alone[1]!) / 2);
  });

  it("counts 3 for a line that passes under a card", () => {
    const tall = { width: 40, height: 600 };
    const cards: Card[] = [["a", 0, 0], ["b", 600, 0]];
    const under = layer([...cards, ["c", 372, -268, tall]], [["a", "b"]]);
    const past = layer([...cards, ["c", 372, 100, tall]], [["a", "b"]]);

    expect(score(under) - score(past)).toBeCloseTo(3);
  });

  it("counts half for each line turned to run left", () => {
    const two = layer([["a", 0, 0], ["b", 400, 0]], [["a", "b"]]);

    expect(score(two, 2) - score(two)).toBe(1);
  });

  it("counts a line to an outside card, and the card towards the size", () => {
    const outside = [{ id: "x", side: "left" as const, name: "x" }];

    // It stands 160 px to the left, so the line is 158 px long.
    expect(score(layer([["a", 0, 0]], [["x", "a"]], outside))).toBeCloseTo(158 / 50);
    // With that and the card's 872 px, 24 px round them, 1264 px do not fit in 1100.
    expect(score(layer([["a", 0, 0, { width: 872 }]], [["x", "a"]], outside))).toBeCloseTo(158 / 50 + (1 - 1100 / 1264) * 20);
  });

  it("scores a layer whose lines say nothing as if it had no names to judge", () => {
    const { input, places } = layer(SHARED, [["a", "b"], ["a", "c"]]);

    expect(judge(input, places)).toMatchObject({ hidden: 0, cut: 0, ends: 0, cards: 0, names: 0, heads: 0, through: 0, near: 0 });
  });

  it("counts a name that the canvas would have no room for", () => {
    // 24 px apart, which is nowhere near enough for a name, on the line or beside it.
    const { input, places } = layer([["a", 0, 0], ["b", 208, 0]], [["a", "b"]]);
    const said = { ...input, lines: input.lines.map((line) => ({ ...line, says: rowsOf("publishes", "", true) })) };

    expect(judge(said, places).hidden).toBe(1);
    expect(scoreOf(said, places) - scoreOf(input, places)).toBeCloseTo(WEIGHTS.hidden);
  });

  it("counts a line through a name, where there is nowhere else for it", () => {
    const { input, places } = layer(
      [["a", 0, 0], ["b", 272, 0], ["c", 136, -300], ["d", 136, 300]],
      [["a", "b"], ["c", "d"]],
    );
    const said = { ...input, lines: input.lines.map((line) => (line.sourceId === "a" ? { ...line, says: rowsOf("places it", "", true) } : line)) };

    expect(judge(said, places).through).toBe(1);
  });

  it("counts 1 for each 5 points of zoom lost to fit 1100 by 750 px", () => {
    expect(score(layer([["a", 0, 0, { width: 2152 }]]))).toBeCloseTo(10);
    expect(score(layer([["a", 0, 0, { height: 1452 }]]))).toBeCloseTo(10);
    expect(score(layer([["a", 0, 0, { width: 1052, height: 702 }]]))).toBe(0);
  });
});
