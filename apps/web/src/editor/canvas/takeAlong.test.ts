import { describe, expect, it } from "vitest";
import { takeAlong } from "./takeAlong.ts";

const SETTLED = new Map([
  ["a", { x: 0, y: 0 }],
  ["b", { x: 320, y: 8 }],
  ["far", { x: 6400, y: 0 }],
]);
const selected = new Set(["a", "b", "far"]);

describe("the rest of a dragged selection", () => {
  it("goes as far from where it was as the cards React Flow moves, however often it is told", () => {
    const moving = new Map<string, { x: number; y: number }>();

    takeAlong(moving, [["a", { x: 8, y: 8 }]], selected, SETTLED);
    takeAlong(moving, [["a", { x: 64, y: 32 }]], selected, SETTLED);

    expect(Object.fromEntries(moving)).toEqual({ a: { x: 64, y: 32 }, b: { x: 384, y: 40 }, far: { x: 6464, y: 32 } });
  });

  it("leaves where React Flow has them the cards it moves itself", () => {
    const moving = new Map<string, { x: number; y: number }>();

    takeAlong(moving, [["a", { x: 8, y: 0 }], ["b", { x: 336, y: 0 }]], selected, SETTLED);

    expect(moving.get("b")).toEqual({ x: 336, y: 0 });
    expect(moving.get("far")).toEqual({ x: 6408, y: 0 });
  });

  it("is let be when what is dragged is not of the selection", () => {
    const moving = new Map<string, { x: number; y: number }>();

    takeAlong(moving, [["a", { x: 8, y: 0 }]], new Set(["b"]), SETTLED);

    expect([...moving.keys()]).toEqual(["a"]);
  });
});
