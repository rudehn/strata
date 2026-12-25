// A box drawn over a layer of over 600 cards takes what is in it, wherever the view goes while it is drawn, as in a
// small layer, where all the cards are drawn. Each gesture is made in both.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { at, card, CARDS, empty, ids, movedByArrow, open, SMALL, view } from "./large.ts";

type Point = { x: number; y: number };
type Canvas = { x: number; y: number; width: number; height: number };

/**
 * The box as it is drawn at the moment it is let go: its corners in the model, and its lower right one on the screen.
 * The view goes on under a pointer held at the edge, so where the box ends cannot be read beforehand.
 */
async function boxLetGo(page: Page): Promise<() => Promise<{ from: Point; to: Point; corner: Point }>> {
  const box = await page.evaluateHandle(() => {
    const none = () => ({ x: NaN, y: NaN });
    const taken = { from: none(), to: none(), corner: none() };
    // Ahead of the app's own handler, which takes the box away.
    window.addEventListener(
      "pointerup",
      () => {
        const drawn = document.querySelector(".react-flow__selection")!.getBoundingClientRect();
        const canvas = document.querySelector(".react-flow")!.getBoundingClientRect();
        const { a: zoom, e, f } = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform);
        const inModel = (x: number, y: number) => ({ x: (x - canvas.x - e) / zoom, y: (y - canvas.y - f) / zoom });
        const corner = { x: drawn.right, y: drawn.bottom };
        Object.assign(taken, { from: inModel(drawn.left, drawn.top), to: inModel(corner.x, corner.y), corner });
      },
      { capture: true, once: true },
    );
    return taken;
  });
  return () => box.jsonValue();
}

/** Moves the pointer there, and holds it until `far` says that the view has gone far enough under it. */
async function hold(page: Page, at: Point, far: (now: { x: number; y: number }) => boolean): Promise<void> {
  await page.mouse.move(at.x, at.y, { steps: 8 });
  // A nudge at a time, as a pointer held at the edge is never quite still.
  for (let i = 0; i < 600 && !far(await view(page)); i++) await page.mouse.move(at.x, at.y + (i % 2));
  expect(far(await view(page))).toBe(true);
}

/** Takes the pointer, while it is down, round the canvas, and says where it is to be let go. */
type Gesture = (page: Page, canvas: Canvas) => Promise<Point>;

const GESTURES: { what: string; keys: string[]; chosen: boolean; gesture: Gesture }[] = [
  {
    what: "goes right, then down",
    keys: ["Shift"],
    chosen: false,
    gesture: async (page, canvas) => {
      const first = await view(page);
      const right = canvas.x + canvas.width - 4;
      const bottom = canvas.y + canvas.height - 4;
      await hold(page, { x: right, y: canvas.y + canvas.height / 2 }, (now) => now.x < first.x - 1500);
      await hold(page, { x: canvas.x + canvas.width / 2, y: bottom }, (now) => now.y < first.y - 400);
      return { x: canvas.x + canvas.width / 2, y: bottom };
    },
  },
  {
    what: "goes right and is then taken back to the first row",
    keys: ["Shift"],
    chosen: false,
    gesture: async (page, canvas) => {
      const first = await view(page);
      await hold(page, { x: canvas.x + canvas.width - 4, y: canvas.y + canvas.height - 80 }, (now) => now.x < first.x - 2500);
      const now = await view(page);
      // Just below the first row.
      return { x: canvas.x + canvas.width / 2, y: canvas.y + now.y + 100 * now.zoom };
    },
  },
  {
    what: "is drawn with the key held that adds to a selection",
    keys: ["Shift", "ControlOrMeta"],
    chosen: true,
    gesture: async (page, canvas) => {
      const first = await view(page);
      await hold(page, { x: canvas.x + canvas.width - 4, y: canvas.y + canvas.height / 2 }, (now) => now.x < first.x - 1500);
      const now = await view(page);
      return { x: canvas.x + canvas.width / 2, y: canvas.y + now.y + 100 * now.zoom };
    },
  },
];

for (const { what, keys, chosen, gesture } of GESTURES) {
  for (const count of [SMALL, CARDS]) {
    test(`a box that ${what} takes what is in it, of ${count} cards`, async ({ page, seed }) => {
      const id = await open(page, seed, count);
      const canvas = (await page.locator(".react-flow").boundingBox())!;
      const flowAt = async ({ x, y }: Point) => {
        const now = await view(page);
        return { x: (x - canvas.x - now.x) / now.zoom, y: (y - canvas.y - now.y) / now.zoom };
      };
      if (chosen) await card(page, "Card 1").click();
      // Above the first card, and right of its left side, so that the box does not hold it.
      const corner = (await card(page, "Card 1").boundingBox())!;
      const start = await empty(page, { x: corner.x + 20, y: canvas.y + 4 });
      const started = await flowAt(start);
      expect(started.y).toBeLessThan(at(0).y);

      for (const key of keys) await page.keyboard.down(key);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const end = await gesture(page, canvas);
      await page.mouse.move(end.x, end.y, { steps: 8 });
      const letGo = await boxLetGo(page);
      await page.mouse.up();
      for (const key of keys) await page.keyboard.up(key);

      // It reaches from where it was begun, wherever the view has gone, to the pointer.
      const { from, to, corner: held } = await letGo();
      expect(from.x).toBeCloseTo(started.x, 0);
      expect(from.y).toBeCloseTo(started.y, 0);
      expect(held.x).toBeCloseTo(end.x, 0);
      expect(held.y).toBeCloseTo(end.y, 0);
      const inBox = ids.slice(0, count).filter((_, i) => {
        const { x, y } = at(i);
        return x >= from.x && y >= from.y && x + 184 <= to.x && y + 64 <= to.y;
      });
      expect(inBox.length).toBeGreaterThan(1);
      expect(await movedByArrow(page, seed, id)).toEqual(inBox);
    });
  }
}
