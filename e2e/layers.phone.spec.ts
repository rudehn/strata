import { devices } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import { card, deep, expectCrumbsApart, ID, openRack } from "./rack.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

/** A finger put down on the middle of something and lifted. */
async function tap(target: Locator): Promise<void> {
  const { x, y, width, height } = (await target.boundingBox())!;
  await target.page().evaluate(
    ({ x, y }) => {
      const target = document.elementFromPoint(x, y)!;
      const finger = { identifier: 0, target, clientX: x, clientY: y, pageX: x, pageY: y };
      for (const type of ["touchstart", "touchend"]) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        const down = type === "touchstart" ? [finger] : [];
        Object.defineProperties(event, {
          touches: { value: down },
          targetTouches: { value: down },
          changedTouches: { value: [finger] },
          view: { value: window },
        });
        target.dispatchEvent(event);
      }
    },
    { x: x + width / 2, y: y + height / 2 },
  );
}

const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });

test("on a phone, a double tap opens a node, and the bar leads back up", async ({ page, seed }) => {
  const model = await openRack(page, seed);

  await tap(card(page, "Rack, 2 inside"));
  await tap(card(page, "Rack, 2 inside"));

  await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
  await expect(heading(page)).toHaveText("Rack");
  await tap(card(page, "Server, 2 inside"));
  await tap(card(page, "Server, 2 inside"));
  await expect(heading(page)).toHaveText("Server");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumbs" });
  // The way up and where this is, and no more.
  await expect(crumbs.getByRole("link")).toHaveCount(1);
  const up = (await crumbs.getByRole("link", { name: "Up to Rack" }).boundingBox())!;
  expect(Math.min(up.width, up.height)).toBeGreaterThanOrEqual(44);
  await crumbs.getByRole("link", { name: "Up to Rack" }).tap();
  await expect(card(page, "Server, 2 inside")).toHaveClass(/selected/);
});

test("on a phone, five levels of long names fit the bar", async ({ page, seed }) => {
  const { ids, names, operations } = deep();
  await openRack(page, seed, ids[4], operations);

  await expect(heading(page)).toHaveText(names[4]!);
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for (const button of ["Add node", "Undo", "Details"]) {
    const { x, width: wide } = (await page.getByRole("button", { name: button }).boundingBox())!;
    expect(x + wide).toBeLessThanOrEqual(width);
  }
  const name = (await heading(page).boundingBox())!;
  // What the save state leaves on the name's row, and none of it under that.
  expect(name.width).toBeGreaterThan(150);
  expect(name.x + name.width).toBeLessThanOrEqual((await page.getByText("Saved", { exact: true }).boundingBox())!.x);
  await expectCrumbsApart(page);
  await expectAccessible(page);
});

// A phone takes where a finger last was for where a pointer rests, which after a double tap is on a card of the layer
// just opened.
test("on a phone, a card that is only under where the finger was shows no connection dots", async ({ page, seed }) => {
  await openRack(page, seed);
  await zoomToFit(page);
  const laptop = card(page, "Laptop");

  await laptop.hover();

  await expect(laptop.locator(".react-flow__handle").first()).toHaveCSS("opacity", "0");
});
