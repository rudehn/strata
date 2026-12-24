import { describe, expect, it } from "vitest";
import { cardsInBox, inModel } from "./box.ts";
import type { CardNode } from "./elements.ts";

const card = (id: string, x: number, y: number, more: Partial<CardNode> = {}) =>
  ({ id, type: "card", data: {}, position: { x, y }, width: 184, height: 64, ...more }) as CardNode;

describe("what a box drawn on the canvas takes", () => {
  it("is where it lies in the model, whatever the view", () => {
    expect(inModel({ x: 100, y: 50, width: 400, height: 200 }, [-300, 20, 2])).toEqual({ x: 200, y: 15, width: 200, height: 100 });
  });

  it("takes the cards wholly inside it, and none that it only touches", () => {
    const cards = [card("in", 8, 8), card("edge", 16, 136), card("half", 300, 8), card("under", 8, 200), card("out", 900, 900)];

    expect(cardsInBox(cards, { x: 0, y: 0, width: 392, height: 200 })).toEqual(["in", "edge"]);
  });

  it("takes no card that cannot be selected, such as a stand-in", () => {
    const cards = [card("a", 8, 8, { type: "standIn", selectable: false }), card("b", 200, 8, { selectable: false })];

    expect(cardsInBox(cards, { x: 0, y: 0, width: 900, height: 900 })).toEqual([]);
  });
});
