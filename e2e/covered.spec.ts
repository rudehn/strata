// That a card hidden under something laid over the canvas is not taken to have been aimed at.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, node, openRack } from "./rack.ts";
import type { Seeding } from "./rack.ts";

async function box(of: Locator) {
  const bounds = await of.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

const middle = async (of: Locator) => {
  const { x, y, width, height } = await box(of);
  return { x: x + width / 2, y: y + height / 2 };
};

/**
 * A message at the bottom of the screen with a card behind it, and a connection being drawn from another card, not yet
 * let go.
 * @returns the model, and a point of the message over the hidden card.
 */
async function drawingOntoMessage(page: Page, seed: Seeding) {
  const id = await openRack(page, seed, undefined, [
    node(randomUUID(), "Printer", 0, 0),
    node(randomUUID(), "Desk", 320, 0),
    node(randomUUID(), "Chair", 0, 240),
  ]);
  await card(page, "Printer").click();
  await page.keyboard.press("Delete");
  const message = page.locator("[data-toast]").filter({ hasText: "Deleted Printer" });
  await expect(message).toBeVisible();
  // Once it has slid in.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  const over = await box(message);
  const at = { x: over.x + 24, y: over.y + over.height / 2 };
  // The empty canvas dragged, which takes the Chair along until it is under that point.
  const chair = await middle(card(page, "Chair"));
  const canvas = await box(page.locator("[data-canvas]"));
  const from = { x: canvas.x + canvas.width / 2, y: canvas.y + 24 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + at.x - chair.x, from.y + at.y - chair.y, { steps: 5 });
  await page.mouse.up();
  const hidden = await box(card(page, "Chair"));
  expect(at.x).toBeGreaterThan(hidden.x);
  expect(at.y).toBeGreaterThan(hidden.y);

  await card(page, "Desk").hover();
  const dot = card(page, "Desk").locator('[data-handleid="left"]');
  await expect(dot).toHaveCSS("opacity", "1");
  const start = await middle(dot);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y, { steps: 10 });
  return { id, at };
}

test("a connection let go on a message connects nothing", async ({ page, seed }) => {
  const { id } = await drawingOntoMessage(page, seed);

  await page.mouse.up();
  // Sent after it, so that once this is saved a connection would have been too.
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  await page.keyboard.type("Shelf");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Saved");

  expect((await seed.read(id)).edges).toEqual([]);
});

test("the connection being drawn neither rings nor snaps to a card under a message", async ({ page, seed }) => {
  const { at } = await drawingOntoMessage(page, seed);

  await expect(page.locator(".react-flow__connection-path")).toBeAttached();
  await expect(page.locator(".strata-target")).toHaveCount(0);
  // The line ends at the pointer.
  const end = await page.locator(".react-flow__connection-path").evaluate((path: SVGPathElement) => {
    const { x, y } = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
    return { x, y };
  });
  expect(Math.hypot(end.x - at.x, end.y - at.y)).toBeLessThan(4);
  await page.mouse.up();
});
