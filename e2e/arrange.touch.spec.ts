// Panning and zooming a preview with real touch input: the browser makes of it what it would of fingers.
import { devices } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { bar, button, canvasCard, cancel, deleteUnder, holdClock, keep, keyboardAt, open, panel, places, saved, shown, still } from "./arranging.ts";
import { finger } from "./finger.ts";
import { expect, test } from "./fixtures.ts";
import { card } from "./rack.ts";

test.use(devices["Pixel 7"]);

const box = async (locator: Locator) => (await locator.boundingBox())!;

for (const width of [390, 360]) {
  test(`at ${width} px one finger pans from a card, and two zoom`, async ({ page, seed }) => {
    await page.setViewportSize({ width, height: 700 });
    const model = await open(page, seed);
    await button(page).tap();
    await shown(page);
    const drawn = await places(page);
    const touch = await finger(page);
    const middle = async () => {
      const { x, y, width, height } = await box(canvasCard(page, "Switch"));
      return { x: x + width / 2, y: y + height / 2 };
    };

    const from = await middle();
    const to = { x: from.x + 40, y: from.y - 30 };
    await touch.down(from);
    await touch.move(from, to);
    await touch.up();
    await still(page);

    // The view went, and the card with it, rather than the card across it.
    const after = await middle();
    expect(Math.abs(after.x - to.x)).toBeLessThanOrEqual(12);
    expect(Math.abs(after.y - to.y)).toBeLessThanOrEqual(12);
    expect(await places(page)).toEqual(drawn);
    await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);

    const scale = () => page.locator(".react-flow__viewport").evaluate((it) => new DOMMatrix(getComputedStyle(it).transform).a);
    const before = await scale();
    const cdp = await page.context().newCDPSession(page);
    const at = await middle();
    const pair = (apart: number) => [{ x: at.x - apart, y: at.y }, { x: at.x + apart, y: at.y }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pair(30) });
    for (let apart = 40; apart <= 90; apart += 10) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pair(apart) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await still(page);

    expect(await scale()).toBeGreaterThan(before * 1.3);
    expect(await places(page)).toEqual(drawn);
    expect((await saved(seed, model)).revision).toBe(1);
  });
}

for (const [name, end, revision] of [["Cancel", cancel, 1], ["Keep", keep, 2]] as const) {
  // A tap that has been in the panel already, after which a browser may count the next ones apart or together.
  test(`after a tap in the panel, a second tap on ${name} does not press what comes back under it`, async ({ page, seed }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.clock.install();
    const model = await open(page, seed);
    // Its left end, as the rest of it may be off so narrow a screen.
    await canvasCard(page, "Scanner").tap({ position: { x: 10, y: 20 } });
    await panel(page).getByRole("textbox", { name: "Name" }).tap();
    const at = await deleteUnder(page, end);
    await button(page).tap();
    await shown(page);
    await holdClock(page);
    const shield = page.locator("[data-panel-shield]");

    await page.touchscreen.tap(at.x, at.y);
    const stayed = await keyboardAt(page);
    await expect(shield).toHaveCount(1);
    await page.touchscreen.tap(at.x, at.y);

    // Where ending the preview put it.
    expect(await stayed()).toBe(true);
    await page.clock.resume();
    await expect(bar(page)).toBeHidden();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(card(page, "Scanner")).toBeVisible();
    expect((await saved(seed, model)).revision).toBe(revision);

    await expect(shield).toHaveCount(0);
    await page.touchscreen.tap(at.x, at.y);
    await expect(card(page, "Scanner")).toHaveCount(0);
  });
}
