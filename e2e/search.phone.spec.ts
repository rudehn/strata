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

const BUTTONS = ["Add node", "Search", "Undo", "Redo", "Arrange", "Connections", "Zoom to fit", "Details"];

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
    // However deep the layer, the bar takes no more of the canvas, and the way up and the way home are both in reach.
    expect((await page.locator(".react-flow").boundingBox())!.y).toBeLessThanOrEqual(80);
    const hit = (x: number, y: number) =>
      page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("aria-label") ?? document.elementFromPoint(x, y)?.closest("a")?.textContent, { x, y });
    const up = (await page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("link").boundingBox())!;
    for (const [x, y] of [[up.x + 2, up.y + 16], [up.x + up.width / 2, up.y + 30]]) expect(await hit(x!, y!)).toContain("Up to");
    // The way up is drawn level with the name, though what takes the touch reaches lower than the row.
    const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
    const chevron = (await page.getByRole("navigation", { name: "Breadcrumbs" }).locator("a svg").boundingBox())!;
    expect(Math.abs(middle(chevron) - middle(name))).toBeLessThanOrEqual(1);
    // The way home is easy to hit: well beyond its mark, to the side and above.
    const home = page.getByRole("link", { name: "Strata, home" });
    const mark = (await home.boundingBox())!;
    for (const [x, y] of [[mark.x - 8, mark.y + 12], [mark.x + 12, mark.y - 5], [mark.x + mark.width + 6, mark.y + 12]]) {
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("aria-label"), { x: x!, y: y! })).toBe("Strata, home");
    }
    const tops = await page
      .getByRole("group", { name: "Editing" })
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().top + button.getBoundingClientRect().height / 2)));
    // The chat's among them.
    expect(tops).toHaveLength(9);
    expect(new Set(tops).size).toBe(1);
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

for (const colorScheme of ["light", "dark"] as const) {
  test(`at 360 px, ${colorScheme}, a type is hidden by touch, from a list that fits the screen`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 360, height: 700 });
    await openRack(page, seed);
    await page.getByRole("button", { name: "Connections", exact: true }).tap();
    const list = page.getByRole("dialog", { name: "Connections" });
    await expectAccessible(page, ["aria-command-name"]);
    const { x, width } = (await list.boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(360);
    // As easy to touch as anything else.
    expect((await list.locator("label").boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await list.getByText("No type").tap();

    await expect(page.locator(".react-flow__edge")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Connections, some hidden" })).toBeVisible();
  });
}
