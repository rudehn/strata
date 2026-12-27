import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { atCorner, variationsOf } from "./arrange.ts";
import { createEngine } from "./engine.ts";
import type { LayoutInput, LayoutKind, Places } from "./input.ts";
import { cardId, holdsRules, inputOf, randomLayers, randomOrders, SLOW } from "./testLayers.ts";
import type { Described } from "./testLayers.ts";

/** The ways each layout that puts cards without a line between them in a grid has of doing so. */
async function inGrid(input: LayoutInput, kind: LayoutKind): Promise<Places[]> {
  const all = variationsOf(input, kind, createEngine());
  // Those that count what is outside come second, and place such a card by it instead.
  const some = kind === "suggested" || kind === "right" ? all.slice(0, all.length / 2) : all;
  return Promise.all(some.map(async ({ lay }) => atCorner(input, await lay())));
}

/**
 * The cards that are joined only to what is outside and that have another card without a line between cards in the way:
 * one in their row, on the side their outside card is on.
 */
function behind(input: LayoutInput, places: Places): string[] {
  const inner = new Set(input.cards.map(({ id }) => id));
  const sideOf = new Map(input.outside.map(({ id, side }) => [id, side]));
  const between = input.lines.filter(({ sourceId, targetId }) => inner.has(sourceId) && inner.has(targetId));
  const linked = new Set(between.flatMap(({ sourceId, targetId }) => [sourceId, targetId]));
  const loose = input.cards.filter(({ id }) => !linked.has(id)).map((card) => ({ ...card, ...places.get(card.id)! }));
  return loose.flatMap((card) => {
    const sides = input.lines.flatMap(({ sourceId, targetId }) => {
      if (sourceId !== card.id && targetId !== card.id) return [];
      return [sideOf.get(sourceId === card.id ? targetId : sourceId)!];
    });
    const covered = loose.some(
      (other) =>
        other.id !== card.id &&
        other.y < card.y + card.height &&
        card.y < other.y + other.height &&
        ((sides.includes("left") && other.x < card.x) || (sides.includes("right") && other.x > card.x)),
    );
    return covered ? [card.id] : [];
  });
}

const names = (...all: string[]) => all.map((name) => ({ name }));
// Two cards joined to one another, so that there is something for every layout to go by, then cards with no such line.
const pair = names("y", "z");
const PAIR: [number, number] = [0, 1];

const LAYERS = {
  "one, with the outside card on the left": {
    cards: [...pair, ...names("a", "b", "c", "d")],
    outside: ["in"],
    links: [PAIR, [6, 3]],
  },
  "one, with the outside card on the right": {
    cards: [...pair, ...names("a", "b", "c", "d")],
    outside: ["out"],
    links: [PAIR, [2, 6]],
  },
  "several on each side": {
    cards: [...pair, ...names("a", "b", "c", "d", "e", "f", "g")],
    outside: ["in", "out"],
    links: [PAIR, [9, 3], [9, 5], [9, 7], [4, 10], [6, 10], [8, 10]],
  },
  "one joined to both sides, among others": {
    cards: [...pair, ...names("a", "b", "c", "d", "e")],
    outside: ["in", "out"],
    links: [PAIR, [7, 4], [4, 8], [7, 6], [5, 8]],
  },
  "more on one side than a square grid has rows": {
    cards: [...pair, ...names("a", "b", "c", "d", "e", "f")],
    outside: ["in"],
    links: [PAIR, [8, 3], [8, 4], [8, 5], [8, 6], [8, 7]],
  },
} satisfies Record<string, Described>;

describe("a card joined only to what is outside", { timeout: SLOW }, () => {
  for (const [what, layer] of Object.entries(LAYERS)) {
    for (const kind of ["suggested", "right", "radial", "force"] as const) {
      it(`has no loose card in the way of its line: ${what}, ${kind}`, async () => {
        const input = inputOf(layer);

        for (const places of await inGrid(input, kind)) {
          expect(behind(input, places)).toEqual([]);
          holdsRules(input, places);
        }
      });
    }
  }

  it("has its place whatever order the layer is read in", async () => {
    const layer = LAYERS["one joined to both sides, among others"];
    const [first] = await inGrid(inputOf(layer), "radial");
    const [second] = await inGrid(inputOf(layer, [5, 2, 9, 1, 7, 3, 8]), "radial");

    expect(second).toEqual(first);
    expect(first!.get(cardId(2))).toBeDefined();
  });

  it("has no loose card in the way in random layers", async () => {
    await fc.assert(
      fc.asyncProperty(randomLayers, randomOrders, async (layer, keys) => {
        const input = inputOf(layer, keys);
        for (const places of await inGrid(input, "radial")) {
          expect(behind(input, places)).toEqual([]);
        }
      }),
      { numRuns: 200 },
    );
  });
});
