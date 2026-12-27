import { describe, expect, it } from "vitest";
import { apart } from "./apart.ts";

const card = (id: string, width = 184) => ({ id, type: "", name: id, width, height: 64 });

/** Whether there are 32 px between every two. */
function spread(cards: ReturnType<typeof card>[], places: ReturnType<typeof apart>) {
  const boxes = cards.map((each) => ({ ...each, ...places.get(each.id)! }));
  return boxes.every((a, i) =>
    boxes
      .slice(i + 1)
      .every(
        (b) =>
          Math.max(b.x - a.x - a.width, a.x - b.x - b.width) >= 32 ||
          Math.max(b.y - a.y - a.height, a.y - b.y - b.height) >= 32,
      ),
  );
}

describe("pushing cards apart", () => {
  it("takes the shorter way, half each", () => {
    const cards = [card("a"), card("b")];
    const places = apart(cards, new Map([["a", { x: 0, y: 0 }], ["b", { x: 0, y: 80 }]]));

    // 64 high and 32 between is 96, which is 16 more than there was.
    expect(places.get("a")!.x).toBe(0);
    expect(places.get("a")!.y).toBeCloseTo(-8, 1);
    expect(places.get("b")!.y).toBeCloseTo(88, 1);
  });

  it("parts two cards at one point by their ids", () => {
    const cards = [card("b"), card("a")];
    const places = apart(cards, new Map([["a", { x: 0, y: 0 }], ["b", { x: 0, y: 0 }]]));

    expect(places.get("a")!.y).toBeLessThan(places.get("b")!.y);
    expect(spread(cards, places)).toBe(true);
  });

  it("goes on until all are apart, however crowded they are", () => {
    const cards = Array.from({ length: 120 }, (_, index) => card(`c${index}`, 40 + (index % 7) * 50));
    const places = apart(cards, new Map(cards.map(({ id }, index) => [id, { x: index % 3, y: index % 2 }])));

    expect(spread(cards, places)).toBe(true);
  });
});

describe("cards that are far enough apart", () => {
  it("stay where they are", () => {
    const cards = [card("a"), card("b")];
    const places = new Map([["a", { x: 0, y: 0 }], ["b", { x: 0, y: 96 }]]);

    expect(apart(cards, places)).toEqual(places);
  });
});
