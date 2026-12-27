import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { arrange, needsEngine } from "./arrange.ts";
import type { LayoutInput, Places } from "./input.ts";
import { cardId, holdsRules, inputOf, randomLayers, randomOrders } from "./testLayers.ts";

const grid = async (input: LayoutInput) => (await arrange(input, "grid", null))!;
/** How many cards stand in the top row. */
const columns = (places: Places) => {
  const top = Math.min(...[...places.values()].map(({ y }) => y));
  return [...places.values()].filter(({ y }) => y === top).length;
};

describe("the grid", () => {
  it("keeps the rules of every layout, and is the same in whatever order the layer is read", async () => {
    await fc.assert(
      fc.asyncProperty(randomLayers, randomOrders, async (layer, keys) => {
        const input = inputOf(layer);
        const places = await grid(input);
        holdsRules(input, places);
        expect(await grid(inputOf(layer, keys))).toEqual(places);
      }),
    );
  });

  it("has its cards in rows by type and then name, from the corner", async () => {
    const input = inputOf({
      cards: [
        { type: "store", name: "Ledger", x: 40, y: 80 },
        { type: "service", name: "Port 10", x: 400, y: 80 },
        { type: "service", name: "Port 2", x: 40, y: 400 },
      ],
    });
    const places = await grid(input);

    expect([places.get(cardId(2)), places.get(cardId(1)), places.get(cardId(0))]).toEqual([
      { x: 40, y: 80 },
      { x: 256, y: 80 },
      { x: 40, y: 176 },
    ]);
  });

  it("takes the number of columns that scores best", async () => {
    // Two side by side would be 1632 px wide, which does not fit.
    const places = await grid(inputOf({ cards: [{ width: 800 }, { width: 800 }] }));

    expect(columns(places)).toBe(1);
  });

  it("has as many columns as rows, more or less, where no other number scores better", async () => {
    const places = await grid(inputOf({ cards: [{}, {}, {}, {}] }));

    expect(columns(places)).toBe(2);
  });

  // Fewer columns of cards this wide would score better than the 13 that go with their number.
  const wide = (count: number) => inputOf({ cards: Array.from({ length: count }, () => ({ width: 400 })) });

  it("tries every number of columns up to 150 cards", async () => {
    expect(columns(await grid(wide(150)))).toBe(12);
  });

  it("tries only that number over 150 cards", async () => {
    expect(columns(await grid(wide(151)))).toBe(13);
  });

  it("gives up once the answer is no longer wanted", async () => {
    const stale = vi.fn(() => stale.mock.calls.length > 1);

    expect(await arrange(inputOf({ cards: [{}, {}] }), "grid", null, stale)).toBeNull();
    expect(stale).toHaveBeenCalledTimes(2);
  });

  it("is what every layout of a layer without lines comes out as", async () => {
    const input = inputOf({ cards: [{}, {}, {}], links: [[1, 1]] });
    const places = await grid(input);

    for (const kind of ["suggested", "right", "radial", "force"] as const) {
      expect(await arrange(input, kind, null)).toEqual(places);
    }
  });
});

describe("the other layouts", () => {
  const input = inputOf({ cards: [{}, {}], links: [[0, 1]] });

  it("are not built yet", async () => {
    for (const kind of ["suggested", "right", "radial", "force"] as const) {
      await expect(arrange(input, kind, null)).rejects.toThrow("not built yet");
    }
  });

  it("need the engine where there are lines, but for Radial", () => {
    expect(needsEngine(input, "suggested")).toBe(true);
    expect(needsEngine(input, "right")).toBe(true);
    expect(needsEngine(input, "force")).toBe(true);
    expect(needsEngine(input, "radial")).toBe(false);
    expect(needsEngine(input, "grid")).toBe(false);
    for (const kind of ["suggested", "right", "force"] as const) expect(needsEngine(inputOf({ cards: [{}] }), kind)).toBe(false);
  });
});
