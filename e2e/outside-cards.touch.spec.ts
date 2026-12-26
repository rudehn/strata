// The cards for what is outside a layer, from real touch input: taps, holds, drags and pinches.
import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { finger } from "./finger.ts";
import { card, ID, node, openRack, RACK } from "./rack.ts";

test.use(devices["Pixel 7"]);

const OPERATIONS = [...RACK, node(randomUUID(), "Disk", 0, 0, ID.backup)];
const BACKUP = "Backup, 1 inside, outside Server";

const layer = (model: string, node?: string) => new RegExp(`/models/${model}${node ? `/${node}` : ""}$`);
const view = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");

async function middle(page: Page, name: string) {
  const { x, y, width, height } = (await card(page, name).boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

async function openFitted(page: Page, seed: Parameters<typeof openRack>[1]) {
  const model = await openRack(page, seed, ID.server, OPERATIONS);
  await page.getByRole("button", { name: "Zoom to fit" }).tap();
  await page.waitForTimeout(500);
  return model;
}

test("a double tap opens an outside card", async ({ page, seed }) => {
  const model = await openFitted(page, seed);
  const touch = await finger(page);
  const at = await middle(page, BACKUP);

  await touch.tap(at);
  await page.waitForTimeout(150);
  await touch.tap(at);

  await expect(page).toHaveURL(layer(model, ID.backup));
  await expect(card(page, "Disk")).toBeVisible();
});

test("a hold on an outside card gives its menu", async ({ page, seed }) => {
  const model = await openFitted(page, seed);
  const touch = await finger(page);

  await touch.down(await middle(page, BACKUP));
  await expect(page.getByRole("menuitem", { name: "Show where it is" })).toBeVisible();
  await touch.up();
  await page.getByRole("menuitem", { name: "Show where it is" }).tap();

  await expect(page).toHaveURL(layer(model));
  await expect(card(page, "Backup, 1 inside")).toHaveClass(/selected/);
});

test("a finger dragged from an outside card moves neither card nor view", async ({ page, seed }) => {
  await openFitted(page, seed);
  const touch = await finger(page);
  const from = await middle(page, BACKUP);
  const [seen, before] = [await view(page), await card(page, BACKUP).boundingBox()];

  await touch.down(from);
  await touch.move(from, { x: from.x - 90, y: from.y + 70 });
  await touch.up();
  await page.waitForTimeout(300);

  expect(await view(page)).toBe(seen);
  expect(await card(page, BACKUP).boundingBox()).toEqual(before);
});

test("two fingers still zoom when the first comes down on an outside card", async ({ page, seed }) => {
  await openFitted(page, seed);
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number; id: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const on = await middle(page, BACKUP);
  const width = (await card(page, BACKUP).boundingBox())!.width;
  const other = { x: 60, y: 600 };

  await send("touchStart", [{ ...on, id: 1 }]);
  await send("touchStart", [{ ...on, id: 1 }, { ...other, id: 2 }]);
  for (let step = 1; step <= 6; step++) {
    await send("touchMove", [{ x: on.x - step * 8, y: on.y + step * 8, id: 1 }, { x: other.x + step * 8, y: other.y - step * 8, id: 2 }]);
  }
  await send("touchEnd", []);

  await expect.poll(async () => (await card(page, BACKUP).boundingBox())!.width).toBeLessThan(width * 0.9);
});

/** Two fingers at once, which `finger` has no way to put down. */
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number; id: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
}

test("a second finger after a drag from an outside card moves nothing until it moves, and one left pans", async ({ page, seed }) => {
  await openFitted(page, seed);
  const send = await fingers(page);
  const from = await middle(page, BACKUP);
  const first = { x: from.x - 90, y: from.y + 40, id: 1 };
  const second = { x: 80, y: 640, id: 2 };
  const seen = await view(page);

  await send("touchStart", [{ ...from, id: 1 }]);
  for (let step = 1; step <= 6; step++) {
    await send("touchMove", [{ x: from.x - step * 15, y: from.y + (step * 20) / 3, id: 1 }]);
  }
  expect(await view(page)).toBe(seen);
  await send("touchStart", [first, second]);
  const before = (await card(page, BACKUP).boundingBox())!;
  await send("touchMove", [{ ...first, x: first.x + 1 }, second]);
  await page.waitForTimeout(100);

  // By no more than the px that the finger moved.
  const after = (await card(page, BACKUP).boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  expect(Math.abs(after.width - before.width)).toBeLessThan(1);

  // The second lifts, and the first pans as a finger does anywhere after a pinch.
  await send("touchEnd", [second]);
  const left = await view(page);
  for (let step = 1; step <= 6; step++) await send("touchMove", [{ ...first, x: first.x + step * 10 }]);
  await expect.poll(() => view(page)).not.toBe(left);
  await send("touchEnd", []);
});
