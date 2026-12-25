import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Rect } from "./geometry.ts";
import { freeSpot } from "./freeSpot.ts";

const SIZE = { width: 184, height: 64 };
const rect = (x: number, y: number): Rect => ({ x, y, ...SIZE });
const near = (a: Rect, b: Rect) =>
  a.x < b.x + b.width + 16 && b.x < a.x + a.width + 16 && a.y < b.y + b.height + 16 && b.y < a.y + a.height + 16;

describe("a free place for a new node", () => {
  it("is where it was wanted, if nothing is there", () => {
    expect(freeSpot({ x: 400, y: 400 }, SIZE, [rect(0, 0)])).toEqual({ x: 400, y: 400 });
  });

  it("is otherwise the nearest one clear of every card by a margin, on the grid", () => {
    const taken: Rect[] = [];
    for (let column = -2; column <= 2; column++) {
      for (let row = -2; row <= 2; row++) taken.push(rect(column * 208, row * 88));
    }

    for (let added = 0; added < 6; added++) {
      const { x, y } = freeSpot({ x: 0, y: 0 }, SIZE, taken);
      expect(taken.filter((other) => near(rect(x, y), other))).toEqual([]);
      expect([x % 8, y % 8].map(Math.abs)).toEqual([0, 0]);
      // Just outside the block of cards, not far away.
      expect(Math.hypot(x, y)).toBeLessThan(700);
      taken.push(rect(x, y));
    }
  });

  // A list is read from the top: what is added to one goes after it, not before.
  it("goes below rather than above, and right rather than left, when they are as near", () => {
    expect(freeSpot({ x: 0, y: 0 }, SIZE, [rect(0, 0)])).toEqual({ x: 0, y: 96 });
    expect(freeSpot({ x: 0, y: 0 }, { width: 16, height: 64 }, [{ x: 0, y: -400, width: 16, height: 800 }])).toEqual({
      x: 48,
      y: 0,
    });
  });

  // Someone presses N in the middle of a model at the size limit, with no room between its cards.
  it("is found beside a block of ten thousand cards without stalling", { timeout: 2000 }, () => {
    const taken = Array.from({ length: 10_000 }, (_, i) => rect((i % 100) * 208, Math.floor(i / 100) * 88));
    const wanted = { x: 50 * 208, y: 50 * 88 };

    const { x, y } = freeSpot(wanted, SIZE, taken);

    expect(taken.filter((other) => near(rect(x, y), other))).toEqual([]);
    expect(y < 0 || y > 99 * 88 || x < 0 || x > 99 * 208).toBe(true);
  });
});

describe("a free place among cards of any size", () => {
  const huge: Rect = { x: -500_000, y: -500_000, width: 1_000_000, height: 1_000_000 };

  it("is found outside a card a million across, on the lattice", { timeout: 2000 }, () => {
    const { x, y } = freeSpot({ x: 0, y: 0 }, SIZE, [huge]);
    expect(near({ x, y, ...SIZE }, huge)).toBe(false);
    expect([x % 24, y % 24].map(Math.abs)).toEqual([0, 0]);
    expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(600_000);
  });

  it("is what was wanted, within reason, where nothing is free", { timeout: 2000 }, () => {
    const all = { x: -1e300, y: -1e300, width: 1e308, height: 1e308 };
    expect(freeSpot({ x: 8, y: 16 }, SIZE, [all])).toEqual({ x: 8, y: 16 });
    expect(freeSpot({ x: 1e300, y: 0 }, SIZE, [])).toEqual({ x: 1e8, y: 0 });
  });
});

describe("a free place, among any cards", () => {
  const card = fc.record({
    x: fc.integer({ min: -600, max: 600 }),
    y: fc.integer({ min: -600, max: 600 }),
    width: fc.integer({ min: 1, max: 400 }),
    height: fc.integer({ min: 1, max: 300 }),
  });

  it("is free, and no spot of the search is nearer and free", async () => {
    await fc.assert(
      fc.property(fc.array(card, { maxLength: 60, size: "max" }), card, (taken, { x, y, width, height }) => {
        const size = { width, height };
        const clear = (at: { x: number; y: number }) => !taken.some((other) => near({ ...at, ...size }, other));

        const found = freeSpot({ x, y }, size, taken);

        expect(clear(found)).toBe(true);
        const distance = Math.hypot(found.x - x, found.y - y);
        const steps = Math.ceil(distance / 24);
        for (let column = -steps; column <= steps; column++) {
          for (let row = -steps; row <= steps; row++) {
            if (Math.hypot(column, row) * 24 < distance - 1e-6) {
              expect(clear({ x: x + column * 24, y: y + row * 24 })).toBe(false);
            }
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe("a free place among lines", () => {
  // A line runs along y = 432 from left to right, as between two cards far off.
  const onLine = ({ y, height }: Rect) => y < 432 && y + height > 432;

  it("keeps clear of them, where there is such a place nearby", () => {
    const { x, y } = freeSpot({ x: 400, y: 400 }, SIZE, [], onLine);

    expect(onLine(rect(x, y))).toBe(false);
    expect(Math.hypot(x - 400, y - 400)).toBeLessThanOrEqual(64);
  });

  it("is on a line rather than far away, where there is none nearby", () => {
    expect(freeSpot({ x: 400, y: 400 }, SIZE, [], () => true)).toEqual({ x: 400, y: 400 });
    const beside = freeSpot({ x: 0, y: 0 }, SIZE, [rect(0, 0)], () => true);
    expect(beside).toEqual(freeSpot({ x: 0, y: 0 }, SIZE, [rect(0, 0)]));
  });

  it("is free of cards as well as of lines", () => {
    const below = rect(400, 472);
    const found = freeSpot({ x: 400, y: 400 }, SIZE, [below], onLine);

    expect(onLine(rect(found.x, found.y))).toBe(false);
    expect(near(rect(found.x, found.y), below)).toBe(false);
  });
});
