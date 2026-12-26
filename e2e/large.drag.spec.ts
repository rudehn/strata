// Dragging in a layer of which only what is in view is drawn: every card of the drag goes as far as the one under the
// pointer, however far out of view it gets.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, ids, open, placed, view } from "./large.ts";
import type { Seeding } from "./large.ts";

/** Card n, counting from 1 as their names do. */
const nth = (n: number) => ids[n - 1]!;
const middle = async (page: Page, called: string) => {
  const box = (await card(page, called).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** Every one of `moved` went by one and the same step of the grid, nothing else did, and one undo puts all back. */
async function expectOneShift(page: Page, seed: Seeding, id: string, before: Awaited<ReturnType<typeof placed>>, moved: string[]) {
  await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  const after = await placed(seed, id);
  const shifts = new Map<string, number>();
  for (const [each, was] of before) {
    const now = after.get(each)!;
    const shift = `${now.x - was.x},${now.y - was.y}`;
    if (shift !== "0,0") shifts.set(shift, (shifts.get(shift) ?? 0) + 1);
  }
  expect([...shifts.values()], `shifts: ${JSON.stringify([...shifts])}`).toEqual([moved.length]);
  const [dx, dy] = [...shifts.keys()][0]!.split(",").map(Number) as [number, number];
  expect([dx % 8, dy % 8].map(Math.abs)).toEqual([0, 0]);
  for (const each of moved) expect(after.get(each)).toEqual({ x: before.get(each)!.x + dx, y: before.get(each)!.y + dy });

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => [...(await placed(seed, id))].sort()).toEqual([...before].sort());
  return { dx, dy };
}

async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 20 });
  await page.mouse.up();
}

const WAYS = [
  { way: "right", grab: "Card 1", two: [1, 3], by: { x: 640, y: 0 } },
  { way: "left", grab: "Card 2", two: [1, 2], by: { x: -600, y: 0 } },
  { way: "down", grab: "Card 1", two: [1, 57], by: { x: 0, y: 500 } },
];

for (const { way, grab, two, by } of WAYS) {
  test(`two cards dragged far ${way} go by one shift`, async ({ page, seed }) => {
    // Seconds alone; on a busy Linux machine the large layer has taken up to 50s of it.
    test.slow();
    const id = await open(page, seed);
    await card(page, `Card ${two[0]}`).click();
    await card(page, `Card ${two[1]}`).click({ modifiers: ["Shift"] });
    const before = await placed(seed, id);

    await drag(page, await middle(page, grab), by);

    await expectOneShift(page, seed, id, before, two.map(nth));
  });

  test(`all cards dragged far ${way} go by one shift`, async ({ page, seed }) => {
    // Seconds alone; on a busy Linux machine the large layer has taken up to 50s of it.
    test.slow();
    const id = await open(page, seed);
    await page.keyboard.press("ControlOrMeta+a");
    const before = await placed(seed, id);

    await drag(page, await middle(page, grab), by);

    await expectOneShift(page, seed, id, before, ids);
  });
}

for (const all of [false, true]) {
  test(`${all ? "all cards" : "two cards"} dragged while the view moves go by one shift`, async ({ page, seed }) => {
    const id = await open(page, seed);
    if (all) await page.keyboard.press("ControlOrMeta+a");
    else {
      await card(page, "Card 1").click();
      await card(page, "Card 3").click({ modifiers: ["Shift"] });
    }
    const before = await placed(seed, id);
    const canvas = (await page.locator(".react-flow").boundingBox())!;
    const from = await middle(page, "Card 1");
    const first = await view(page);

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // Held at the edge, a nudge at a time, until the view has gone far.
    const edge = { x: canvas.x + canvas.width - 4, y: from.y + 80 };
    await page.mouse.move(edge.x, edge.y, { steps: 10 });
    for (let i = 0; i < 600 && (await view(page)).x > first.x - 1500; i++) await page.mouse.move(edge.x, edge.y + (i % 2));
    expect((await view(page)).x).toBeLessThan(first.x - 1500);
    await page.mouse.up();

    const { dx } = await expectOneShift(page, seed, id, before, all ? ids : [nth(1), nth(3)]);
    expect(dx).toBeGreaterThan(1500);
  });
}
