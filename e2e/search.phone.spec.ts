import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, deep, ID, openRack } from "./rack.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

async function expectWithin(page: Page, names: string[]): Promise<void> {
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for (const name of names) {
    const { x, width: wide } = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(x + wide).toBeLessThanOrEqual(width);
  }
}

const BUTTONS = ["Add node", "Search", "Undo", "Redo", "Zoom to fit", "Details"];

for (const width of [390, 360]) {
  test(`at ${width} px the buttons have a row of their own, which leaves the name room`, async ({ page, seed }) => {
    await page.setViewportSize({ width, height: 700 });
    const { ids, operations } = deep();
    await openRack(page, seed, ids[4], operations);

    await expectWithin(page, BUTTONS);
    const name = (await page.getByRole("main").getByRole("heading", { level: 1 }).boundingBox())!;
    expect(name.width).toBeGreaterThan(150);
    const add = (await page.getByRole("button", { name: "Add node" }).boundingBox())!;
    expect(add.y).toBeGreaterThanOrEqual(name.y + name.height);
    await expectAccessible(page);
  });
}

test("on a phone, something is found and gone to by touch", async ({ page, seed }) => {
  await openRack(page, seed);

  await page.getByRole("button", { name: "Search" }).tap();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await dialog.getByRole("combobox", { name: "Search the model" }).fill("database");
  // The dialog's focus guards are nameless buttons for VoiceOver: the library's own. It waits for the sheet to be up.
  await expectAccessible(page, ["aria-command-name"]);
  // The field stays clear of a keyboard, which covers the lower part of the screen.
  const box = (await dialog.getByRole("combobox").boundingBox())!;
  expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height / 2);
  await dialog.getByRole("option", { name: /Database/ }).tap();

  await expect(page).toHaveURL(new RegExp(`/${ID.server}$`));
  await expect(card(page, "Database")).toHaveClass(/selected/);
  await expect(card(page, "Database")).toBeInViewport();
});
