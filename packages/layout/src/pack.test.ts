import { describe, expect, it } from "vitest";
import type { Card } from "./input.ts";
import { byTypeAndName, gridOf, pack } from "./pack.ts";
import type { Block } from "./pack.ts";

const card = (id: string, fields: Partial<Card> = {}): Card => ({ id, type: "", name: id, width: 184, height: 64, ...fields });

/** Cards in one row, as a block. */
function row(ids: string[], fields: Partial<Card> = {}, loose = false): Block {
  const cards = ids.map((id) => card(id, fields));
  return { cards, places: gridOf(cards, cards.length), loose };
}

describe("cards by type and name", () => {
  it("go by type, then name with numbers by their size, then id", () => {
    const cards = [
      card("5", { type: "store", name: "A" }),
      card("4", { type: "service", name: "Port 10" }),
      card("3", { type: "service", name: " Port 2" }),
      card("2", { type: "service", name: "alike" }),
      card("1", { type: "service", name: "alike" }),
    ];

    expect([...cards].sort(byTypeAndName).map(({ id }) => id)).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("a grid", () => {
  it("is as wide in each column as its widest card, and as high in each row as its highest, with 32 px between", () => {
    const cards = [card("a", { width: 101 }), card("b", { height: 90 }), card("c", { width: 203 }), card("d")];

    expect([...gridOf(cards, 2)]).toEqual([
      ["a", { x: 0, y: 0 }],
      // 203 and 32 more, up to the grid.
      ["b", { x: 240, y: 0 }],
      // 90 and 32 more, up to the grid.
      ["c", { x: 0, y: 128 }],
      ["d", { x: 240, y: 128 }],
    ]);
  });
});

describe("packing blocks", () => {
  it("puts each block to the right or below, whichever keeps the whole nearer a screen's shape", () => {
    const places = pack([row(["a", "b"]), row(["c"]), row(["d"])]);

    // The first is 400 by 64. Below it is nearer a screen's shape than beside it, and so again for the third: below
    // takes 320 on a screen, against 405 to the right of the first.
    expect(places.get("a")).toEqual({ x: 0, y: 0 });
    expect(places.get("c")).toEqual({ x: 0, y: 128 });
    expect(places.get("d")).toEqual({ x: 0, y: 256 });
  });

  it("goes to the right where that keeps the shape", () => {
    const tall = { height: 400 };
    const places = pack([row(["a"], tall), row(["b"], tall)]);

    // 64 px after the first one's 184, up to the grid.
    expect(places.get("b")).toEqual({ x: 248, y: 0 });
  });

  it("takes the blocks of most cards first, then by their first card's type and name, and loose cards last", () => {
    const tall = { height: 400 };
    const places = pack([
      row(["loose", "more", "most"], tall, true),
      row(["z"], { ...tall, type: "a" }),
      row(["a"], { ...tall, type: "b" }),
      row(["m", "n"], tall),
    ]);
    // The cards are given in the order their blocks were put down.
    expect([...places.keys()]).toEqual(["m", "n", "z", "a", "loose", "more", "most"]);
  });

  it("does not mind where a block's own places start", () => {
    const moved: Block = { cards: [card("a")], places: new Map([["a", { x: -80, y: 160 }]]) };

    expect(pack([moved]).get("a")).toEqual({ x: 0, y: 0 });
  });

  it("gives nothing for nothing", () => {
    expect(pack([]).size).toBe(0);
  });
});
