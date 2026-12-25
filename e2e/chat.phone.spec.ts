// The chat on a phone: the same sheet as the details, with the field above the on-screen keyboard.
import { expect, expectAccessible, test } from "./fixtures.ts";
import { ask, card, chatButton, conversation, field, open, panel, RACK, short } from "./chatting.ts";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("is a sheet at the bottom, with the field and buttons easy to hit", async ({ page, seed }) => {
  await open(page, seed);
  await chatButton(page).tap();
  await expect(field(page)).toBeFocused();

  const sheet = (await panel(page).boundingBox())!;
  expect(sheet.width).toBe(390);
  expect(sheet.y + sheet.height).toBe(844);
  // Some of the canvas stays in sight.
  expect(sheet.y).toBeGreaterThan(844 * 0.3);
  const box = (await field(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  for (const name of ["Send", "Close"]) {
    expect((await panel(page).getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(28);
  }
  await expectAccessible(page, ["region"]);
});

test("stays above the on-screen keyboard", async ({ page, seed }) => {
  await open(page, seed);
  await chatButton(page).tap();
  await expect(field(page)).toBeVisible();

  // A browser on a phone lays its keyboard over the page, and says so through the visual viewport alone.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => 500 });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });

  await expect.poll(async () => {
    const box = (await field(page).boundingBox())!;
    return box.y + box.height;
  }).toBeLessThanOrEqual(500);
  expect((await panel(page).boundingBox())!.y).toBeGreaterThanOrEqual(0);
});

test("lets the canvas be seen when a link is tapped", async ({ page, seed, language }) => {
  await open(page, seed);
  language.says([{ text: `Look at the [Rack](node:${short(RACK)}).` }]);
  await chatButton(page).tap();
  await ask(page, "Where?");

  await conversation(page).getByRole("button", { name: "Rack" }).tap();

  await expect(card(page, RACK)).toHaveClass(/selected/);
  await expect.poll(async () => {
    const [node, sheet] = [(await card(page, RACK).boundingBox())!, (await panel(page).boundingBox())!];
    return node.y + node.height <= sheet.y && node.x >= 0 && node.x + node.width <= 390;
  }).toBe(true);
  await expect(field(page)).not.toBeFocused();
});

test("stands on the keyboard also with the view panned a little, with nothing under it", async ({ page, seed }) => {
  await open(page, seed);
  await chatButton(page).tap();
  await expect(field(page)).toBeVisible();

  // Panned to within 40 px of the page's end: the keyboard is still there.
  await page.evaluate(() => {
    const view = window.visualViewport!;
    Object.defineProperty(view, "height", { configurable: true, get: () => 500 });
    Object.defineProperty(view, "offsetTop", { configurable: true, get: () => 300 });
    view.dispatchEvent(new Event("resize"));
  });

  await expect.poll(async () => {
    const box = (await panel(page).boundingBox())!;
    return box.y + box.height;
  }).toBe(800);
  // No room is kept for what the keyboard covers.
  expect(await panel(page).evaluate((element) => element.style.paddingBottom)).toBe("0px");
});

test("leaves the on-screen keyboard down after Try again", async ({ page, seed, language }) => {
  await open(page, seed);
  language.says([{ status: 400, body: { error: { message: "No." } } }], [{ text: "Here." }]);
  await chatButton(page).tap();
  await ask(page, "Fail.");

  await conversation(page).getByRole("button", { name: "Try again" }).tap();

  await expect(conversation(page)).toBeFocused();
  await expect(conversation(page)).toContainText("Here.");
});
