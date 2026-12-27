import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { layoutInput, unavailable } from "./input.ts";
import { cardId, inputOf, layerOf, outsideId, randomLayers, randomOrders, saidOn } from "./testLayers.ts";

describe("the input of a layout", () => {
  it("is the same in whatever order the model's nodes and connections are read", async () => {
    await fc.assert(
      fc.property(randomLayers, randomOrders, (layer, keys) => {
        expect(inputOf(layer, keys)).toEqual(inputOf(layer));
      }),
    );
  });

  it("has each card with its size, type and name, and each list by id", () => {
    const input = inputOf(
      { cards: [{ type: "store", name: "Ledger", width: 200, height: 80 }, {}], outside: ["Clerk"], links: [[2, 0], [0, 1]] },
      [9, 8, 7, 6, 5, 4, 3, 2, 1],
    );

    expect(input.cards).toEqual([
      { id: cardId(0), type: "store", name: "Ledger", width: 200, height: 80 },
      { id: cardId(1), type: "service", name: "Node 101", width: 184, height: 64 },
    ]);
    expect(input.lines.map(({ sourceId, targetId }) => [sourceId, targetId])).toEqual([
      [outsideId(0), cardId(0)],
      [cardId(0), cardId(1)],
    ]);
    expect(input.outside).toEqual([{ id: outsideId(0), side: "left", name: "Clerk" }]);
  });

  it("has what each line says, and nothing of one that says nothing", () => {
    const input = inputOf({ cards: [{}, {}, {}], links: [[0, 1, "reads"], [1, 2]] });

    expect(input.lines.map(({ says }) => says)).toEqual([{ name: "reads", ends: "", named: true, small: false }, undefined]);
  });

  it("leaves out a card's connection to itself", () => {
    const input = inputOf({ cards: [{}, {}], links: [[0, 0], [0, 1]] });

    expect(input.lines.map(({ sourceId, targetId }) => [sourceId, targetId])).toEqual([[cardId(0), cardId(1)]]);
  });

  it("counts the card for the rest of what is outside as an outside card", () => {
    const outside = Array.from({ length: 14 }, (_, i) => `Caller ${i}`);
    const input = inputOf({ cards: [{}], outside, links: outside.map((_, i): [number, number] => [i + 1, 0]) });

    expect(input.outside).toHaveLength(12);
    expect(input.outside).toContainEqual({ id: "more:left", side: "left", name: "" });
    expect(input.lines).toContainEqual({
      id: `more:left>${cardId(0)}`,
      sourceId: "more:left",
      targetId: cardId(0),
      says: { name: "3 connections", ends: "", named: true, small: false },
    });
  });

  it("has the top left of the arrangement there is, on the grid", () => {
    const { view, boxes } = layerOf({ cards: [{ x: 101, y: 300 }, { x: 400, y: -27 }], outside: ["Far"], links: [[2, 0]] });
    // Where an outside card stands has no say.
    boxes.set(outsideId(0), { x: -900, y: -900, width: 184, height: 64 });

    expect(layoutInput(view, boxes, saidOn).corner).toEqual({ x: 104, y: -24 });
  });

  it("has a corner just short of 0 at 0, and not at -0", () => {
    expect(inputOf({ cards: [{ x: -1, y: -3 }] }).corner).toEqual({ x: 0, y: 0 });
  });
});

describe("why a layout is not to be had", () => {
  const none = inputOf({ cards: [{}, {}] });
  const outsideOnly = inputOf({ cards: [{}, {}], outside: ["Clerk"], links: [[2, 0]] });
  const inner = inputOf({ cards: [{}, {}], links: [[0, 1]] });
  const between = "There are no connections between the cards of this layer";

  it("says so for every layout that goes by lines where there are none", () => {
    expect(unavailable(none, "right")).toBe("There are no connections in this layer");
    expect(unavailable(none, "radial")).toBe(between);
    expect(unavailable(none, "force")).toBe(between);
  });

  it("counts a line to an outside card for Left to right alone", () => {
    expect(unavailable(outsideOnly, "right")).toBeNull();
    expect(unavailable(outsideOnly, "radial")).toBe(between);
    expect(unavailable(outsideOnly, "force")).toBe(between);
  });

  it("finds all of them to be had with a connection between two cards", () => {
    for (const kind of ["suggested", "right", "radial", "force", "grid"] as const) expect(unavailable(inner, kind)).toBeNull();
  });

  it("always has Suggested and Grid", () => {
    expect(unavailable(none, "suggested")).toBeNull();
    expect(unavailable(none, "grid")).toBeNull();
  });
});
