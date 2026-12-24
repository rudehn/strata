import { describe, expect, it } from "vitest";
import { rectOfSteps, stepsOf } from "./useViewSteps.ts";

const SIZE = { width: 1440, height: 780 };

/** How many views a pan of 60 frames, 10 px each way on screen, goes through. */
const views = (zoom: number) =>
  new Set(Array.from({ length: 60 }, (_, i) => stepsOf({ x: -i * 10, y: -i * 6, zoom }, SIZE))).size;

describe("the view in steps", () => {
  it("is not known before the size of the canvas is", () => {
    expect(stepsOf({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 0 })).toBeNull();
  });

  it("holds all that is on screen", () => {
    for (const zoom of [2, 1, 0.3, 0.02]) {
      const view = rectOfSteps(stepsOf({ x: 37, y: -512, zoom }, SIZE)!);

      expect(view.x).toBeLessThanOrEqual(-37 / zoom);
      expect(view.y).toBeLessThanOrEqual(512 / zoom);
      expect(view.x + view.width).toBeGreaterThanOrEqual((SIZE.width - 37) / zoom);
      expect(view.y + view.height).toBeGreaterThanOrEqual((SIZE.height + 512) / zoom);
    }
  });

  it("changes no more often far out than close in, as a pan goes", () => {
    const close = views(1);

    for (const zoom of [0.6, 0.27, 0.1, 0.02]) expect(views(zoom), `at ${zoom}`).toBeLessThanOrEqual(close * 2);
  });

  it("takes in a margin round it, in the model's pixels", () => {
    expect(rectOfSteps("0,0,256,512", 100)).toEqual({ x: -100, y: -100, width: 456, height: 712 });
  });
});
