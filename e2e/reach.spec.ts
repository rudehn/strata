// What making a connection does to the view, connecting what is outside a layer, the levels left out of the
// breadcrumbs, and "N inside" when zoomed far out.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { finger } from "./finger.ts";
import { expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import { card, connection, deep, edge, ID, node, openRack } from "./rack.ts";

const panel = (page: Page) => page.getByRole("complementary");
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Breadcrumbs" });
const layer = (model: string, id?: string) => new RegExp(`/models/${model}${id ? `/${id}` : ""}$`);
const view = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}
async function middle(locator: Locator) {
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2 };
}
/** From a dot of one card to the middle of another. */
async function draw(page: Page, from: Locator, side: string, to: Locator): Promise<void> {
  await from.hover();
  const start = await middle(from.locator(`.react-flow__handle[data-handleid="${side}"]`));
  const end = await middle(to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 5 });
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
}
/** Waits for the panel, and for whatever moving of the view it sets off. */
async function settled(page: Page): Promise<void> {
  await expect(panel(page)).toBeVisible();
  let last: string | null = null;
  await expect.poll(async () => last === (last = await view(page)), { intervals: [200] }).toBe(true);
}
const scaleOf = (style: string | null) => Number(/scale\(([\d.]+)\)/.exec(style ?? "")![1]);

const two = (x: number, y: number): Operation[] => [node(ID.router, "Router", 0, 0), node(ID.backup, "Backup", x, y)];

test.describe("making a connection", () => {
  test("leaves the view as it was where both ends are clear of the panel", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(0, 240));
    const before = await view(page);

    await draw(page, card(page, "Router"), "bottom", card(page, "Backup"));
    await settled(page);

    expect(await view(page)).toBe(before);
  });

  test("moves the view only as far as brings the end under the panel clear", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(640, 0));
    const [router, backup] = [await box(card(page, "Router")), await box(card(page, "Backup"))];

    await draw(page, card(page, "Router"), "right", card(page, "Backup"));
    await settled(page);

    const canvas = await box(page.locator("[data-canvas]"));
    const [from, to] = [await box(card(page, "Router")), await box(card(page, "Backup"))];
    expect(backup.x + backup.width).toBeGreaterThan(canvas.x + canvas.width);
    expect(to.x + to.width).toBeCloseTo(canvas.x + canvas.width - 16, 0);
    expect(to.x - from.x).toBeCloseTo(backup.x - router.x, 0);
    expect([from.y, to.y]).toEqual([router.y, backup.y]);
  });

  test("zooms out where the two do not fit beside the panel", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(900, 0));
    const before = scaleOf(await view(page));

    await draw(page, card(page, "Router"), "right", card(page, "Backup"));
    await settled(page);

    expect(scaleOf(await view(page))).toBeLessThan(before);
    await expect(card(page, "Router")).toBeInViewport({ ratio: 0.99 });
    await expect(card(page, "Backup")).toBeInViewport({ ratio: 0.99 });
  });

  test("by C brings an end out of view just into it", async ({ page, seed }) => {
    await openRack(page, seed, undefined, [node(ID.router, "Router", 0, 0), node(ID.rack, "Rack", 0, 300)]);
    // Panned, so that the Rack is below what can be seen.
    await page.mouse.move(100, 300);
    await page.mouse.down();
    await page.mouse.move(100, 500, { steps: 5 });
    await page.mouse.up();
    await expect(card(page, "Rack")).not.toBeInViewport();
    const before = scaleOf(await view(page));

    await card(page, "Router").click();
    await settled(page);
    await page.keyboard.press("c");
    await page.getByRole("option", { name: "Rack" }).click();
    await expect(panel(page)).toHaveAccessibleName("Router to Rack");
    await settled(page);

    expect(scaleOf(await view(page))).toBe(before);
    const canvas = await box(page.locator("[data-canvas]"));
    const rack = await box(card(page, "Rack"));
    expect(rack.y + rack.height).toBeCloseTo(canvas.y + canvas.height - 16, 0);
  });

  test("zooming out for one side does not centre the other", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(0, 900));
    await zoomToFit(page);
    // Back to full size, with only the Router in sight.
    await page.setViewportSize({ width: 1280, height: 500 });
    const before = { view: scaleOf(await view(page)), router: await middle(card(page, "Router")) };

    await card(page, "Router").click();
    await settled(page);
    await page.keyboard.press("c");
    await page.getByRole("option", { name: "Backup" }).click();
    await expect(panel(page)).toHaveAccessibleName("Router to Backup");
    await settled(page);

    const k = scaleOf(await view(page)) / before.view;
    expect(k).toBeLessThan(1);
    const canvas = await box(page.locator("[data-canvas]"));
    const centre = canvas.x + canvas.width / 2;
    expect((await middle(card(page, "Router"))).x).toBeCloseTo(centre + (before.router.x - centre) * k, 0);
  });

  test("does not zoom out for two that only just fit", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(0, 400));
    const [router, backup] = [await box(card(page, "Router")), await box(card(page, "Backup"))];
    const tall = backup.y + backup.height - router.y;
    const canvas = await box(page.locator("[data-canvas]"));
    // A window in which the two leave less than the usual margin above and below.
    await page.setViewportSize({ width: 1280, height: Math.round(720 - canvas.height + tall + 20) });
    await expect(card(page, "Backup")).not.toBeInViewport({ ratio: 0.99 });
    const before = scaleOf(await view(page));

    await card(page, "Router").click();
    await settled(page);
    await page.keyboard.press("c");
    await page.getByRole("option", { name: "Backup" }).click();
    await expect(panel(page)).toHaveAccessibleName("Router to Backup");
    await settled(page);

    expect(scaleOf(await view(page))).toBe(before);
    await expect(card(page, "Router")).toBeInViewport({ ratio: 1 });
    await expect(card(page, "Backup")).toBeInViewport({ ratio: 1 });
  });

  test("does not zoom a view from far out in", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(0, 240));
    await page.locator(".react-flow__pane").hover({ position: { x: 640, y: 300 } });
    await page.mouse.wheel(0, 400);
    await expect.poll(async () => scaleOf(await view(page))).toBeLessThan(0.8);
    const before = await view(page);

    await draw(page, card(page, "Router"), "bottom", card(page, "Backup"));
    await settled(page);

    expect(await view(page)).toBe(before);
  });
});

test.describe("making a connection on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("moves the view up only as far as brings the end under the sheet clear", async ({ page, seed }) => {
    await openRack(page, seed, undefined, two(0, 200));
    const [router, backup] = [await box(card(page, "Router")), await box(card(page, "Backup"))];
    const before = scaleOf(await view(page));

    await draw(page, card(page, "Router"), "bottom", card(page, "Backup"));
    await settled(page);

    const sheet = await box(panel(page));
    const [from, to] = [await box(card(page, "Router")), await box(card(page, "Backup"))];
    expect(backup.y + backup.height).toBeGreaterThan(sheet.y);
    expect(to.y + to.height).toBeCloseTo(sheet.y - 16, 0);
    expect([from.x, to.x]).toEqual([router.x, backup.x]);
    expect(scaleOf(await view(page))).toBe(before);
  });
});

const [TRAY, SINK] = [randomUUID(), randomUUID()];
const feeds = Array.from({ length: 13 }, () => randomUUID());
const FED: Operation[] = [
  node(TRAY, "Tray", 0, 0),
  node(SINK, "Sink", 0, 0, TRAY),
  ...feeds.flatMap((id, n) => [node(id, `Feed ${String(n + 1).padStart(2, "0")}`, 800, n * 100), edge(id, SINK)]),
];

test.describe("a connection dragged", () => {
  test("from one outside card to another is made, and offers to go there", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    const laptop = card(page, "Laptop, outside Server");
    const backup = card(page, "Backup, outside Server");

    await laptop.hover();
    const from = await middle(laptop.locator('[data-handleid="right"]'));
    const to = await middle(backup);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    // It shows that it would be taken, as any card does.
    await expect(backup.locator(".strata-card")).toHaveClass(/strata-target/);
    await page.mouse.up();

    await expect(page.getByText("Connected Laptop to Backup")).toBeVisible();
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
    await page.getByRole("button", { name: "Go there" }).click();
    await expect(page).toHaveURL(layer(model));
    await expect(connection(page, "Laptop to Backup")).toHaveClass(/selected/);
  });

  const refusal = (page: Page) => page.getByText("That card stands for several nodes.", { exact: true });
  const connectTo = (page: Page) => page.locator("[data-toast]").getByRole("button", { name: "Connect to…" });
  const picker = (page: Page) => page.getByRole("dialog", { name: "Connect to…" });

  /** Drags from the Sink, which is not selected, onto the card for the rest. */
  async function refuse(page: Page): Promise<void> {
    await zoomToFit(page);
    await draw(page, card(page, "Sink"), "bottom", card(page, "2 more, outside Tray"));
    await expect(refusal(page)).toBeVisible();
    await expect(card(page, "Sink")).not.toHaveClass(/selected/);
  }

  test("onto the card for the rest says why not, and offers to connect by name", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, FED);
    await refuse(page);
    // A message with something to do goes after ten seconds, which what follows can take on a busy machine. It stays
    // while the pointer is on it, as it does for a person who is reading it.
    await refusal(page).hover();
    await expectAccessible(page);
    expect((await seed.read(model)).revision).toBe(1);

    await connectTo(page).click();

    await expect(picker(page)).toContainText("A connection from Sink.");
    await expect(picker(page).getByRole("combobox")).toBeFocused();
    await expect(refusal(page)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(card(page, "Sink")).toBeFocused();
  });

  test("onto the card for the rest offers it to the keyboard too", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, FED);
    await refuse(page);

    await page.keyboard.press("F6");
    for (let presses = 0; presses < 4 && !(await connectTo(page).evaluate((el) => el === document.activeElement)); presses++) {
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");

    await expect(picker(page).getByRole("combobox")).toBeFocused();
  });

  test("leaves C to the card that has the keyboard, with nothing selected", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, FED);
    await refuse(page);
    await expect(card(page, "Sink")).toBeFocused();

    await page.keyboard.press("c");

    await expect(picker(page)).toContainText("A connection from Sink.");
  });

  test("says nothing of that card once another layer is come to", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, FED);
    await refuse(page);

    await page.keyboard.press("u");

    await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
    // Well before it would go by itself.
    await expect(refusal(page)).toBeHidden({ timeout: 3000 });
    await expect(connectTo(page)).toBeHidden({ timeout: 1000 });
  });

  test("offers nothing once the model has been left", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, FED);
    await refuse(page);

    await page.getByRole("link", { name: "Strata" }).click();

    await expect(connectTo(page)).toBeHidden();
  });
});

test.describe("a connection dragged by finger", () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

  test("onto the card for the rest offers to connect by name", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, FED);
    await zoomToFit(page);
    const hand = await finger(page);
    // A finger draws only from a selected card: the others show no dots to it.
    await hand.tap(await middle(card(page, "Sink")));
    await expect(card(page, "Sink")).toHaveClass(/selected/);
    await zoomToFit(page);
    const from = await middle(card(page, "Sink").locator('[data-handleid="bottom"]'));
    const to = await middle(card(page, "2 more, outside Tray"));

    await hand.down(from);
    await hand.move(from, to);
    // The finger comes to rest on the card before it lifts. Lifted while still moving, it has flung the page as far as
    // the browser is concerned, and some take the next tap to be the one that stops it.
    await page.waitForTimeout(250);
    await hand.move(to, to);
    await hand.up();
    await expect(page.getByText("That card stands for several nodes.", { exact: true })).toBeVisible();
    await hand.tap(await middle(page.locator("[data-toast]").getByRole("button", { name: "Connect to…" })));

    await expect(page.getByRole("dialog", { name: "Connect to…" })).toContainText("A connection from Sink.");
  });
});

test.describe("the levels left out of the breadcrumbs", () => {
  const more = (page: Page) => crumbs(page).getByRole("button", { name: "2 more levels" });

  test("are all in a menu, from the top down, and gone to by mouse", async ({ page, seed }) => {
    const { ids, names, operations } = deep();
    const model = await openRack(page, seed, ids[4], operations);

    await expect(crumbs(page).getByRole("link")).toHaveCount(3);
    await more(page).click();
    await expect(page.getByRole("menuitem")).toHaveText([names[0]!, names[1]!]);
    // The menu is over the page rather than in it.
    await expectAccessible(page, ["region"]);
    await page.getByRole("menuitem", { name: names[0]! }).click();

    await expect(page).toHaveURL(layer(model, ids[0]));
    await expect(card(page, `${names[1]}, 1 inside`)).toHaveClass(/selected/);
  });

  test("are gone to by keyboard, saving what was being typed", async ({ page, seed }) => {
    const { ids, names, operations } = deep();
    const model = await openRack(page, seed, ids[4], operations);
    // An empty node opens with its details.
    await panel(page).getByRole("textbox", { name: "Description" }).fill("Half");

    await more(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(layer(model, ids[1]));
    await expect(card(page, `${names[2]}, 1 inside`)).toHaveClass(/selected/);
    await expect.poll(async () => (await seed.read(model)).nodes.find((each) => each.id === ids[4])!.description).toBe("Half");
  });
});

test.describe("the menu of levels on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });

  test("has a target for a finger, without moving the breadcrumbs apart", async ({ page, seed }) => {
    const { ids, operations } = deep();
    await openRack(page, seed, ids[4], operations);
    const more = crumbs(page).getByRole("button", { name: "2 more levels" });
    const { x, y } = await middle(more);
    const hit = (dx: number, dy: number) =>
      more.evaluate((button, at) => button.contains(document.elementFromPoint(at.x, at.y)), { x: x + dx, y: y + dy });

    for (const [dx, dy] of [[-21, 0], [21, 0], [0, -21], [0, 21]] as const) expect(await hit(dx, dy)).toBe(true);
    expect((await box(more)).width).toBe(24);
  });
});

test.describe("\"inside\" zoomed far out", () => {
  const held = (page: Page) => card(page, "Rack, 1 inside");
  const button = (page: Page) => held(page).locator("[data-open-inside]");
  const rack = () => [node(ID.rack, "Rack", 0, 0), node(ID.server, "Server", 0, 0, ID.rack)];
  async function zoomOut(page: Page): Promise<void> {
    await page.locator(".react-flow__pane").hover({ position: { x: 20, y: 200 } });
    for (let turns = 0; turns < 12; turns++) await page.mouse.wheel(0, 400);
    await expect.poll(async () => (await box(held(page))).width).toBeLessThan(40);
  }

  test("is not there to be seen or reached by Tab, and comes back", async ({ page, seed }) => {
    await openRack(page, seed, undefined, rack());
    await expect(button(page)).toBeVisible();

    await zoomOut(page);

    await expect(button(page)).toBeHidden();
    await held(page).focus();
    await page.keyboard.press("Tab");
    await expect(button(page)).not.toBeFocused();
    await page.locator("[data-canvas]").focus();
    await page.keyboard.press("Shift+Digit1");
    await expect(button(page)).toBeVisible();
  });

  test("leaves the keyboard to its card when it goes while it has it", async ({ page, seed }) => {
    await openRack(page, seed, undefined, rack());
    await held(page).focus();
    await page.keyboard.press("Tab");
    await expect(button(page)).toBeFocused();

    await zoomOut(page);

    await expect(held(page)).toBeFocused();
  });
});
