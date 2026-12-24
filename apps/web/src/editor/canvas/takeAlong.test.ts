import { describe, expect, it } from "vitest";
import { takeAlong } from "./takeAlong.ts";

const from = new Map([
  ["a", { x: 0, y: 0 }],
  ["b", { x: 320, y: 8 }],
  ["far", { x: 6400, y: 0 }],
]);
const selected = new Set(["a", "b", "far"]);
const drag = { lead: "a", from };
const taken = (...moved: [string, { x: number; y: number }][]) => {
  const moving = new Map<string, { x: number; y: number }>();
  takeAlong(moving, moved, drag, selected);
  return Object.fromEntries(moving);
};

describe("a drag", () => {
  it("takes every selected card as far as the lead has gone from where it began", () => {
    const moving = new Map<string, { x: number; y: number }>();

    takeAlong(moving, [["a", { x: 8, y: 8 }]], drag, selected);
    takeAlong(moving, [["a", { x: 64, y: 32 }]], drag, selected);

    expect(Object.fromEntries(moving)).toEqual({ a: { x: 64, y: 32 }, b: { x: 384, y: 40 }, far: { x: 6464, y: 32 } });
  });

  it("does not take React Flow's word for the others, which it may have let go of where they were", () => {
    const stale = taken(["far", { x: 6400, y: 0 }], ["a", { x: 640, y: 0 }], ["b", { x: 400, y: 8 }]);

    expect(stale).toEqual({ a: { x: 640, y: 0 }, b: { x: 960, y: 8 }, far: { x: 7040, y: 0 } });
  });

  it("takes the lead and what is selected, though the lead is not among them", () => {
    const moving = new Map<string, { x: number; y: number }>();

    takeAlong(moving, [["a", { x: 8, y: 0 }]], drag, new Set(["b"]));

    expect([...moving.keys()].sort()).toEqual(["a", "b"]);
  });

  it("is of the lead alone when nothing is selected", () => {
    const moving = new Map<string, { x: number; y: number }>();

    takeAlong(moving, [["a", { x: 8, y: 0 }]], drag, new Set());

    expect([...moving.keys()]).toEqual(["a"]);
  });

  it("changes nothing while nothing is said of the lead", () => {
    expect(taken(["b", { x: 400, y: 8 }])).toEqual({});
  });
});
