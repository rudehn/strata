import { describe, expect, it } from "vitest";
import { areaOf, rectOfArea } from "./useViewArea.ts";

const SIZE = { width: 1440, height: 780 };

/** The part of the model on screen. */
const seen = (x: number, y: number, zoom: number) => ({
  x: -x / zoom,
  y: -y / zoom,
  width: SIZE.width / zoom,
  height: SIZE.height / zoom,
});

/** How many areas a pan of 60 frames, 10 by 6 px on screen each, goes through. */
function areas(zoom: number): number {
  let last: string | null = null;
  const all = new Set<string>();
  for (let i = 0; i < 60; i++) all.add((last = areaOf({ x: -i * 10, y: -i * 6, zoom }, SIZE, last))!);
  return all.size;
}

describe("the area worked out round the view", () => {
  it("is not known before the size of the canvas is", () => {
    expect(areaOf({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 0 }, null)).toBeNull();
  });

  it("holds all that is on screen", () => {
    for (const zoom of [2, 1, 0.3, 0.02]) {
      const view = rectOfArea(areaOf({ x: 37, y: -512, zoom }, SIZE, null)!);
      const screen = seen(37, -512, zoom);

      expect(view.x).toBeLessThanOrEqual(screen.x);
      expect(view.y).toBeLessThanOrEqual(screen.y);
      expect(view.x + view.width).toBeGreaterThanOrEqual(screen.x + screen.width);
      expect(view.y + view.height).toBeGreaterThanOrEqual(screen.y + screen.height);
    }
  });

  it("stays as it is for as long as it holds the screen, so a pan to and fro asks for nothing", () => {
    const first = areaOf({ x: 0, y: 0, zoom: 1 }, SIZE, null);

    expect(areaOf({ x: -90, y: 90, zoom: 1 }, SIZE, first)).toBe(first);
    expect(areaOf({ x: -100, y: 0, zoom: 1 }, SIZE, first)).not.toBe(first);
  });

  it("is chosen again once it is far larger than it need be, as after zooming in", () => {
    const far = areaOf({ x: 0, y: 0, zoom: 0.1 }, SIZE, null);

    const near = areaOf({ x: -720, y: -390, zoom: 1 }, SIZE, far);

    expect(rectOfArea(near!).width).toBeLessThan(2000);
  });

  it("changes as seldom far out as close in, as a pan goes", () => {
    for (const zoom of [1, 0.6, 0.27, 0.1, 0.02]) expect(areas(zoom), `at ${zoom}`).toBeLessThanOrEqual(7);
  });

  it("takes in a margin round it, in the model's pixels", () => {
    expect(rectOfArea("0,0,256,512", 100)).toEqual({ x: -100, y: -100, width: 456, height: 712 });
  });
});
