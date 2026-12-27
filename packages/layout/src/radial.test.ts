import { describe, expect, it } from "vitest";
import type { Places } from "./input.ts";
import { radial } from "./radial.ts";
import { cardId, inputOf } from "./testLayers.ts";
import type { Described } from "./testLayers.ts";

const all = (described: Described) => Promise.all(radial(inputOf(described)).map(async ({ lay }) => lay()));
// Every card is as large, so their corners stand as their middles do.
const from = (places: Places, middle: number, index: number) => ({
  x: places.get(cardId(index))!.x - places.get(cardId(middle))!.x,
  y: places.get(cardId(index))!.y - places.get(cardId(middle))!.y,
});
const names = (...list: string[]) => list.map((name) => ({ name }));
const star: Described = { cards: names("b", "a", "c", "d", "e"), links: [[1, 0], [1, 2], [1, 3], [1, 4]] };

describe("rings", () => {
  it("are about the card with the most neighbors, with the others round it from the top", async () => {
    const [places] = await all(star);

    expect(from(places!, 1, 0).x).toBeCloseTo(from(places!, 1, 3).x * -1);
    expect(from(places!, 1, 0).y).toBeCloseTo(from(places!, 1, 3).y * -1);
    // By name, "b" comes first.
    expect(from(places!, 1, 0).x).toBeGreaterThan(0);
    expect(from(places!, 1, 0).y).toBeLessThan(0);
  });

  it("take the first by name where two have as many neighbors", async () => {
    const [places] = await all({ cards: names("z", "a"), links: [[0, 1]] });

    // The middle is "a", and "z" is halfway round its ring: straight below.
    expect(from(places!, 1, 0).x).toBeCloseTo(0);
    expect(from(places!, 1, 0).y).toBeGreaterThan(0);
  });

  it("are a half, about two thirds and most as high as they are wide, the middle one first", async () => {
    const found = await all(star);
    const shapes = found.map((places) => Math.abs(from(places, 1, 0).y / from(places, 1, 0).x));

    expect(shapes.map((shape) => shape.toFixed(2))).toEqual(["0.68", "0.50", "0.85"]);
  });

  it("give each branch a slice as wide as its number of end cards", async () => {
    // Two branches, of which the first ends in three cards and the second is one.
    const [places] = await all({
      cards: names("m", "a", "b", "p", "q", "r"),
      links: [[0, 1], [0, 2], [1, 3], [1, 4], [1, 5], [0, 2]],
    });
    const angle = (index: number) => {
      const { x, y } = from(places!, 1, index);
      return Math.atan2(y, x);
    };
    // "a" has the most neighbors and is the middle: "m", with "b" beyond it, ends in one card, and so do p, q and r.
    // Each has a quarter of the way round, in the order m, p, q, r from the top.
    const quarters = [0, 3, 4, 5].map((index) => {
      const turn = (angle(index) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
      return Math.floor(turn / (Math.PI / 2));
    });
    expect(quarters).toEqual([0, 1, 2, 3]);
  });

  it("grow until the cards are apart, however many there are", async () => {
    const cards = Array.from({ length: 80 }, () => ({}));
    const [places] = await all({ cards, links: cards.slice(1).map((_, index): [number, number] => [0, index + 1]) });
    const corners = [...places!.values()];

    for (const [i, a] of corners.entries()) {
      for (const b of corners.slice(i + 1)) {
        expect(Math.abs(a.x - b.x) >= 184 + 32 || Math.abs(a.y - b.y) >= 64 + 32).toBe(true);
      }
    }
  });
});
