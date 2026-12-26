// The same by touch, on a phone: a finger may go off the canvas with what it drags, and come back. Where React Flow
// puts the cards after its view has moved under a finger is its own affair, so each gesture is made in a small layer
// too, where all the cards are drawn, and a large one has to come out the same.
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { finger } from "./finger.ts";
import type { Point } from "./finger.ts";
import { expect, test } from "./fixtures.ts";
import { card, CARDS, ids, open, placed, SMALL } from "./large.ts";
import type { Seeding } from "./large.ts";

test.use(devices["Pixel 7"]);

const middle = async (page: Page, called: string): Promise<Point> => {
  const box = (await card(page, called).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** Drags Card 1 in a layer of `count` cards, and says by how much each card that moved did. */
async function dragged(page: Page, seed: Seeding, count: number, { all, off }: { all: boolean; off: boolean }) {
  const id = await open(page, seed, count);
  const before = await placed(seed, id);
  if (all) await page.keyboard.press("ControlOrMeta+a");
  const from = await middle(page, "Card 1");
  const touch = await finger(page);
  // The page's time is the test's to move on, so that the panel does not open under the finger.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  if (!all) await touch.tap(from);
  // Only a card that is picked can be dragged by a finger.
  await expect(page.locator(`.react-flow__node[data-id="${ids[0]!}"]`)).toHaveClass(/selected/);
  await page.clock.runFor(150);

  const to = { x: from.x + 40, y: from.y + 80 };
  await touch.down(from);
  // Past the left of the screen by much more than what is drawn round it.
  const away = { x: -500, y: from.y };
  if (off) await touch.move(from, away);
  await touch.move(off ? away : from, to);
  await page.clock.runFor(300);
  await touch.up();
  await page.clock.resume();

  await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  const after = await placed(seed, id);
  const moved = new Map(
    [...before]
      .map(([each, was]) => [each, { x: after.get(each)!.x - was.x, y: after.get(each)!.y - was.y }] as const)
      .filter(([, by]) => by.x !== 0 || by.y !== 0),
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => [...(await placed(seed, id))].sort()).toEqual([...before].sort());
  return moved;
}

for (const all of [false, true]) {
  for (const off of [false, true]) {
    const what = `${all ? "all cards" : "a card"} dragged by a finger ${off ? "off the canvas and back" : "far"}`;
    test(`${what} ${all ? "go" : "goes"} by one shift, as in a small layer`, async ({ page, seed }) => {
      // Two large layers are made, opened and worked on: about 15s alone, and up to 55s on a busy Linux machine.
      test.slow();
      await page.clock.install();

      const small = await dragged(page, seed, SMALL, { all, off });
      const large = await dragged(page, seed, CARDS, { all, off });

      expect([...large.keys()].sort()).toEqual((all ? ids : [ids[0]!]).toSorted());
      const shifts = new Set([...large.values()].map((by) => `${by.x},${by.y}`));
      expect([...shifts]).toHaveLength(1);
      const shift = large.get(ids[0]!)!;
      expect(shift).toEqual(small.get(ids[0]!));
      expect([Math.abs(shift.x % 8), Math.abs(shift.y % 8)]).toEqual([0, 0]);
      // It has come back with the finger, which ends a little to the right of where it began and further down.
      expect(shift.x).toBeGreaterThan(0);
      expect(shift.x).toBeLessThan(200);
      expect(shift.y).toBeGreaterThan(40);
      expect(shift.y).toBeLessThan(100);
    });
  }
}
