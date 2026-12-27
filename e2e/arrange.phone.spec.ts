// Arranging on a phone, by touch: the bar as a sheet at the bottom, and the panel put away meanwhile.
import { devices } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { bar, button, canvasCard, cancel, deleteUnder, holdClock, keep, layout, note, open, panel, saved, shown, still, view } from "./arranging.ts";
import { atRest, expect, expectAccessible, test } from "./fixtures.ts";
import { card } from "./rack.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

/** A finger's width, which is as small as a thing to press may be. */
const TARGET = 44;
const ROWS = [["Suggested", "Left to right"], ["Radial", "Force", "Grid"], ["Cancel", "Keep"]];

const box = async (locator: Locator) => (await locator.boundingBox())!;
const choice = (page: Page, name: string) => (name === "Cancel" ? cancel(page) : name === "Keep" ? keep(page) : layout(page, name));

/** Starts a preview by touch, and waits for it to come to rest. */
async function tapArrange(page: Page): Promise<void> {
  await button(page).tap();
  await shown(page);
}

/** That every card is in the window, clear of the sheet and of what lies over the top of the canvas. */
async function expectInSight(page: Page): Promise<void> {
  const width = page.viewportSize()!.width;
  const sheet = await box(bar(page));
  const top = (await box(note(page))).y;
  const cards = await page.locator(".react-flow__node").all();
  expect(cards.length).toBeGreaterThan(1);
  for (const each of cards) {
    const { x, y, width: wide, height } = await box(each);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + wide).toBeLessThanOrEqual(width);
    expect(y).toBeGreaterThanOrEqual(top);
    expect(y + height).toBeLessThanOrEqual(sheet.y);
  }
}

for (const width of [390, 360, 320]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`at ${width} px, ${colorScheme}, the bar is a sheet of three rows, each choice as large as a finger`, async ({ page, seed }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 700 });
      await open(page, seed);

      await tapArrange(page);

      const tops: number[] = [];
      const sides: string[] = [];
      for (const names of ROWS) {
        const boxes = await Promise.all(names.map((name) => box(choice(page, name))));
        expect(new Set(boxes.map(({ y }) => Math.round(y))).size, names.join()).toBe(1);
        tops.push(boxes[0]!.y);
        sides.push(`${Math.round(boxes[0]!.x)} to ${Math.round(boxes.at(-1)!.x + boxes.at(-1)!.width)}`);
        // Those of a row share it evenly.
        expect(new Set(boxes.map(({ width: wide }) => Math.round(wide))).size, names.join()).toBe(1);
        for (const [index, { x, width: wide, height }] of boxes.entries()) {
          expect(height, names[index]).toBeGreaterThanOrEqual(TARGET);
          expect(wide, names[index]).toBeGreaterThanOrEqual(TARGET);
          expect(x + wide).toBeLessThanOrEqual(width);
          // Nothing of a name is cut off.
          expect(await choice(page, names[index]!).evaluate((it) => it.scrollWidth <= it.clientWidth), names[index]).toBe(true);
        }
      }
      expect([...tops].sort((a, b) => a - b)).toEqual(tops);
      // Each row is as wide as the others.
      expect(new Set(sides).size, sides.join()).toBe(1);
      // From one edge of the screen to the other, and down to its bottom.
      const sheet = await box(bar(page));
      expect([sheet.x, sheet.width, sheet.y + sheet.height]).toEqual([0, width, 700]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // The toolbar is one row, the button that started this among them.
      const toolbar = await page
        .getByRole("group", { name: "Editing" })
        .getByRole("button")
        .evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().top + each.getBoundingClientRect().height / 2)));
      expect(toolbar).toHaveLength(9);
      expect(new Set(toolbar).size).toBe(1);
      await expectInSight(page);
      await expectAccessible(page);
    });
  }

  test(`at ${width} px a failed layout says so clear of the sheet, with a button as large as a finger`, async ({ page, seed, problems }) => {
    problems.allow(/Failed to load resource/);
    await page.setViewportSize({ width, height: 700 });
    await open(page, seed);
    await page.context().route("**/layoutWorker-*.js", (route) => route.abort("connectionreset"));

    await button(page).tap();

    await expect(bar(page).getByRole("status")).toHaveText("The layout could not be worked out.");
    const again = bar(page).getByRole("button", { name: "Try again" });
    const pressed = await box(again);
    expect(pressed.height).toBeGreaterThanOrEqual(TARGET);
    expect(pressed.width).toBeGreaterThanOrEqual(TARGET);
    await atRest(page);
    const said = await box(page.locator("[data-arrange-status] > div"));
    expect(said.x).toBeGreaterThanOrEqual(0);
    expect(said.x + said.width).toBeLessThanOrEqual(width);
    // Little of the screen is taken by it, and none of the sheet.
    expect(said.height).toBeLessThanOrEqual(64);
    expect(said.y + said.height).toBeLessThanOrEqual((await box(bar(page))).y);
    await expectAccessible(page);
  });
}

for (const [name, end] of [["Cancel", cancel], ["Keep", keep]] as const) {
  test(`an open panel, scrolled down, is out of sight in the preview and back as it was after ${name}`, async ({ page, seed }) => {
    await page.clock.install();
    await open(page, seed);
    await canvasCard(page, "Switch").tap();
    const body = page.locator('[data-slot="side-panel-body"]');
    await expect(panel(page)).toBeVisible();
    await body.evaluate((it) => it.scrollTo(0, 120));
    const scroll = await body.evaluate((it) => it.scrollTop);
    expect(scroll).toBeGreaterThan(60);
    await still(page);
    const [looked, height] = [await view(page), (await box(panel(page))).height];

    await tapArrange(page);

    await expect(panel(page)).toBeHidden();
    // The cards have all the room down to the sheet, the panel's among it.
    await expectInSight(page);
    expect((await box(bar(page))).y).toBeGreaterThan(700 - height);

    await end(page).tap();

    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("Switch");
    expect(await body.evaluate((it) => it.scrollTop)).toBe(scroll);
    await still(page);
    // Its return moves nothing: the view is that of before, or of the preview that was kept.
    const rested = await view(page);
    await page.clock.runFor(600);
    expect(await view(page)).toBe(rested);
    if (name === "Cancel") expect(rested).toBe(looked);
  });
}

test("a panel on the chat is put away and comes back on the chat, whose button is off meanwhile", async ({ page, seed }) => {
  await open(page, seed);
  const chat = page.getByRole("button", { name: "Chat", exact: true });
  await chat.tap();
  await expect(page.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");

  await tapArrange(page);

  await expect(panel(page)).toBeHidden();
  await expect(chat).toHaveAttribute("aria-disabled", "true");
  await chat.tap({ force: true });
  await page.keyboard.press("a");
  await expect(bar(page)).toBeVisible();
  await expect(panel(page)).toBeHidden();

  await cancel(page).tap();

  await expect(panel(page)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
  await expect(chat).not.toHaveAttribute("aria-disabled", "true");
});

test("a message stands above the sheet, not on it", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").tap();
  await panel(page).getByRole("button", { name: "Move into…" }).tap();
  await page.getByRole("option", { name: /^Files/ }).tap();
  const message = page.locator("[data-toast]").filter({ hasText: "Moved Mail into Files" });
  await expect(message).toBeVisible();

  await tapArrange(page);

  await expect(message).toBeVisible();
  await atRest(page);
  const [said, sheet] = [await box(message), await box(bar(page))];
  expect(said.y + said.height).toBeLessThanOrEqual(sheet.y);
  // Just above it, not as high as the panel that is put away would have had it.
  expect(sheet.y - (said.y + said.height)).toBeLessThanOrEqual(16);
});

/** Two taps in quick succession where the middle of it is. */
async function doubleTap(page: Page, locator: Locator): Promise<void> {
  const { x, y, width, height } = await box(locator);
  await page.touchscreen.tap(x + width / 2, y + height / 2);
  await page.touchscreen.tap(x + width / 2, y + height / 2);
}

/** What lies over a panel that has only just come back. */
const shield = (page: Page) => page.locator("[data-panel-shield]");

/** That no node was added and nothing opened. */
async function expectNothingMore(page: Page, url: string): Promise<void> {
  await expect(page.locator(".react-flow__node input")).toHaveCount(0);
  await expect(card(page, "New node")).toHaveCount(0);
  await expect(page).toHaveURL(url);
}

for (const [name, end, revision] of [["Cancel", cancel, 1], ["Keep", keep, 2]] as const) {
  test(`a double tap on ${name} opens nothing and adds nothing`, async ({ page, seed }) => {
    const model = await open(page, seed);
    const url = page.url();
    await tapArrange(page);

    await doubleTap(page, end(page));

    await expect(bar(page)).toBeHidden();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expectNothingMore(page, url);
    expect((await saved(seed, model)).revision).toBe(revision);
  });
}

test("a double tap on the “Undo” of a message opens nothing and adds nothing", async ({ page, seed }) => {
  const model = await open(page, seed);
  const url = page.url();
  await canvasCard(page, "Scanner").tap();
  await panel(page).getByRole("button", { name: "Delete" }).tap();
  await expect(card(page, "Scanner")).toHaveCount(0);
  await tapArrange(page);
  const undo = page.locator("[data-toast]").getByRole("button", { name: "Undo", exact: true });
  await atRest(page);

  await doubleTap(page, undo);

  await expect(bar(page)).toBeHidden();
  await expect(card(page, "Scanner")).toBeVisible();
  await expectNothingMore(page, url);
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(3);
});

for (const [name, end, revision] of [["Cancel", cancel, 1], ["Keep", keep, 2]] as const) {
  for (const width of [390, 360]) {
    test(`at ${width} px a second tap on ${name} does not press what the panel brings back under it`, async ({ page, seed }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.clock.install();
      const model = await open(page, seed);
      await canvasCard(page, "Scanner").tap();
      const at = await deleteUnder(page, end);
      await tapArrange(page);
      await holdClock(page);

      await page.touchscreen.tap(at.x, at.y);
      await expect(shield(page)).toHaveCount(1);
      await page.touchscreen.tap(at.x, at.y);

      await page.clock.resume();
      await expect(bar(page)).toBeHidden();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      await expect(card(page, "Scanner")).toBeVisible();
      expect((await saved(seed, model)).revision).toBe(revision);

      // A tap meant for it, once the two are too far apart to be a double tap, does what it says.
      await expect(shield(page)).toHaveCount(0);
      await page.touchscreen.tap(at.x, at.y);
      await expect(card(page, "Scanner")).toHaveCount(0);
    });
  }
}

test("“Try again”, tapped, leaves the keyboard on the chosen layout", async ({ page, seed, problems }) => {
  problems.allow(/Failed to load resource/);
  await open(page, seed);
  await page.context().route("**/layoutWorker-*.js", (route) => route.abort("connectionreset"));
  await button(page).tap();
  const again = bar(page).getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();
  await page.context().unroute("**/layoutWorker-*.js");

  await again.tap();

  await shown(page);
  await expect(layout(page, "Suggested")).toBeFocused();
});

test("at 320 px, what is said after a second failure, and its button, fit on the sheet’s width", async ({ page, seed, problems }) => {
  problems.allow(/Failed to load resource/);
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page, seed);
  await page.context().route("**/layoutWorker-*.js", (route) => route.abort("connectionreset"));
  await button(page).tap();
  const again = bar(page).getByRole("button", { name: "Try again" });
  await again.tap();

  const state = bar(page).getByRole("status");
  await expect(state).toHaveText("The layout could not be worked out. Reload the page if this keeps happening.");
  await atRest(page);
  const said = await box(state.locator(".."));
  const sheet = await box(bar(page));
  expect(said.x).toBeGreaterThanOrEqual(0);
  expect(said.x + said.width).toBeLessThanOrEqual(320);
  expect(said.y).toBeGreaterThanOrEqual(0);
  expect(said.y + said.height).toBeLessThanOrEqual(sheet.y);
  const tried = await box(again);
  expect(tried.x + tried.width).toBeLessThanOrEqual(said.x + said.width);
  expect(tried.height).toBeGreaterThanOrEqual(TARGET);
  expect(await state.evaluate((it) => it.scrollWidth <= it.clientWidth)).toBe(true);
  await expectAccessible(page);
});

/** That every card is on the canvas and above the bar, whichever shape the bar has. */
async function expectOnCanvas(page: Page): Promise<void> {
  const canvas = await box(page.locator("[data-canvas]"));
  const sheet = await box(bar(page));
  for (const each of await page.locator(".react-flow__node").all()) {
    const { x, y, width, height } = await box(each);
    expect(x).toBeGreaterThanOrEqual(canvas.x);
    expect(x + width).toBeLessThanOrEqual(canvas.x + canvas.width);
    expect(y).toBeGreaterThanOrEqual(canvas.y);
    expect(y + height).toBeLessThanOrEqual(sheet.y);
  }
}

test("turning the phone in a preview brings every card into sight again, and turning it back too", async ({ page, seed }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await open(page, seed);
  await tapArrange(page);

  await page.setViewportSize({ width: 844, height: 390 });
  await atRest(page);
  await still(page);
  await expectOnCanvas(page);

  await page.setViewportSize({ width: 390, height: 760 });
  await atRest(page);
  await still(page);
  await expectInSight(page);
});

test("as the window narrows to a phone’s, the keyboard in the chat goes to the chosen layout, not to nothing", async ({ page, seed }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page, seed);
  await page.getByRole("button", { name: "Chat", exact: true }).tap();
  await tapArrange(page);
  const message = panel(page).getByRole("textbox", { name: "Message" });
  await message.tap();
  await expect(message).toBeFocused();

  await page.setViewportSize({ width: 390, height: 760 });

  await expect(panel(page)).toBeHidden();
  await expect(layout(page, "Suggested")).toBeFocused();
});
