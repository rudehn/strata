// "In plain sight" under a finger, from real touch input.
import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { finger } from "./finger.ts";
import { expect, test } from "./fixtures.ts";
import { card, ID, node, openRack } from "./rack.ts";

test.use(devices["Pixel 7"]);

const inside = (page: Page, name: string) => card(page, name).getByRole("button", { name: /inside/ });
const panel = (page: Page) => page.getByRole("complementary");

async function middle(locator: Locator) {
  const { x, y, width, height } = (await locator.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

test("\"inside\" is at least 44 px to hit, and a tap on it opens the node", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  const { x, y } = await middle(inside(page, "Rack, 2 inside"));
  // As the card is on screen, whatever it is zoomed to.
  const zoom = await page.locator(".react-flow__viewport").evaluate((it: HTMLElement) => new DOMMatrix(it.style.transform).a);
  for (const [dx, dy] of [[0, -21.5], [0, 21.5], [-21.5, 0], [21.5, 0]]) {
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.textContent, [x + dx! * zoom, y + dy! * zoom]);
    expect(hit).toBe("2 inside");
  }

  await (await finger(page)).tap({ x, y });

  await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
  await expect(panel(page)).toHaveCount(0);
});

test("\"inside\" is still 44 px to hit, both ways, where a layer too large to be read opens", async ({ page, seed }) => {
  const [west, mid, east] = [randomUUID(), randomUUID(), randomUUID()];
  await openRack(page, seed, undefined, [
    node(west, "West", -3000, 0),
    node(mid, "Middle", 0, 0),
    node(east, "East", 3000, 0),
    node(randomUUID(), "Held", 0, 0, mid),
  ]);
  const { x, y } = await middle(inside(page, "Middle, 1 inside"));
  await expect(page.locator(".react-flow__viewport")).toHaveAttribute("style", /scale\(0\.75\)/);

  for (const [dx, dy] of [[0, -21.5], [0, 21.5], [-21.5, 0], [21.5, 0]]) {
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.textContent, [x + dx!, y + dy!]);
    expect(hit, `${dx}, ${dy}`).toBe("1 inside");
  }
});

test("a double tap on \"inside\" opens once, and names or adds nothing", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  const at = await middle(inside(page, "Rack, 2 inside"));
  const touch = await finger(page);

  await touch.tap(at);
  await touch.tap(at);

  await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
  expect((await seed.read(model)).revision).toBe(1);
});

test("a swipe that starts on \"inside\" of a card that is not picked moves the view, and opens nothing", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  const from = await middle(inside(page, "Rack, 2 inside"));
  const touch = await finger(page);

  await touch.down(from);
  await touch.move(from, { x: from.x, y: from.y + 80 });
  await touch.up();

  await expect.poll(async () => (await middle(inside(page, "Rack, 2 inside"))).y).toBeGreaterThan(from.y + 40);
  await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
  expect((await seed.read(model)).revision).toBe(1);
});

test("a connection made by touch is selected without the keyboard coming up", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [node(ID.router, "Router", 0, 0), node(ID.backup, "Backup", 0, 160)]);
  const router = card(page, "Router");
  const touch = await finger(page);
  await touch.tap(await middle(router));
  await panel(page).getByRole("button", { name: "Connect to…" }).tap();
  const dialog = page.getByRole("dialog", { name: "Connect to…" });
  await dialog.getByRole("option", { name: /^Backup/ }).tap();

  await expect(panel(page).getByRole("heading", { name: "Router to Backup" })).toBeVisible();
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
  await expect(panel(page).getByRole("textbox", { name: "Name" })).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.matches("input, textarea"))).toBe(false);
});
