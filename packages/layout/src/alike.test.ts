import { describe, expect, it } from "vitest";
import { inOrder } from "./alike.ts";
import type { Card } from "./input.ts";

const card = (name: string, fields: Partial<Card> = {}): Card => ({ id: name, type: "", name, width: 184, height: 64, ...fields });
/** Lines as pairs of names. */
const lines = (...pairs: [string, string][]) =>
  pairs.map(([sourceId, targetId], at) => ({ id: `l${at}`, sourceId, targetId }));
/** Cards one below another, in the order given. */
const column = (...names: string[]) => new Map(names.map((name, at) => [name, { x: 0, y: at * 96 }]));
/** The names from the top down. */
const down = (places: ReadonlyMap<string, { y: number }>) =>
  [...places].sort(([, a], [, b]) => a.y - b.y).map(([name]) => name);

describe("cards that could swap places without changing the drawing", () => {
  it("go down their column by type, then name with numbers by their size, then id", () => {
    const cards = [
      card("x", { type: "store", name: "A" }),
      card("y", { name: "Port 10" }),
      card("z", { name: "Port 2" }),
      card("w", { name: "Port 10" }),
    ];
    const links = lines(["hub", "x"], ["hub", "y"], ["hub", "z"], ["hub", "w"]);

    expect(down(inOrder(cards, links, column("x", "y", "z", "w")))).toEqual(["z", "w", "y", "x"]);
  });

  it("share only the places that they hold among themselves", () => {
    const cards = ["c", "odd", "a"].map((name) => card(name));
    const places = column("c", "odd", "a");

    const ordered = inOrder(cards, lines(["hub", "c"], ["hub", "a"], ["other", "odd"]), places);

    expect(down(ordered)).toEqual(["a", "odd", "c"]);
    expect(ordered.get("odd")).toEqual(places.get("odd"));
  });

  it.each([
    ["other neighbors", lines(["hub", "b"], ["other", "a"])],
    ["a line the other way", lines(["hub", "b"], ["a", "hub"])],
    ["another number of lines", lines(["hub", "b"], ["hub", "a"], ["hub", "a"])],
    ["a line more to a card outside", lines(["hub", "b"], ["hub", "a"], ["a", "outside"])],
  ])("are not those with %s", (_, links) => {
    const places = column("b", "a");

    expect(inOrder([card("a"), card("b")], links, places)).toEqual(places);
  });

  it.each([{ width: 200 }, { height: 80 }])("are not those of another size (%o)", (size) => {
    const places = column("b", "a");

    expect(inOrder([card("a", size), card("b")], lines(["hub", "a"], ["hub", "b"]), places)).toEqual(places);
  });

  it("are not those of another column", () => {
    const places = new Map([["b", { x: 0, y: 0 }], ["a", { x: 320, y: 96 }]]);

    expect(inOrder([card("a"), card("b")], lines(["hub", "a"], ["hub", "b"]), places)).toEqual(places);
  });
});
