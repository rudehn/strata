// Where the rows of lists, the menu of a line and the panel of a line lead.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { finger } from "./finger.ts";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, combined, connection, edge, ID, node, openRack } from "./rack.ts";

const panel = (page: Page) => page.getByRole("complementary");
const list = (page: Page, name: string) => panel(page).getByRole("list", { name });
/** The part of each row that goes to a node, and the part that shows the connection. */
const goes = (within: Locator) => within.getByRole("button", { name: /^From|^To/ });
const shows = (within: Locator) => within.getByRole("button", { name: /^Show the connection/ });
const labels = (buttons: Locator) => buttons.evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
const arrows = (within: Locator) =>
  goes(within).evaluateAll((all) =>
    all.map((row) => (row.querySelector("svg")!.classList.contains("lucide-arrow-left") ? "left" : "right")),
  );
const layer = (model: string, id?: string) => new RegExp(`/models/${model}${id ? `/${id}` : ""}$`);

/** A click on a line, a third of the way along it, where no card or name is over it. */
async function pointOn(line: Locator): Promise<{ x: number; y: number }> {
  await expect(line).toBeAttached();
  return line.locator(".react-flow__edge-path").evaluate((path: SVGPathElement) => {
    const point = path.getPointAtLength(path.getTotalLength() * 0.3).matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
}
async function clickLine(line: Locator, button: "left" | "right" = "left"): Promise<void> {
  const { x, y } = await pointOn(line);
  await line.page().mouse.click(x, y, { button });
}

const [TRAY, SINK, TAP, SHED] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const feeds = Array.from({ length: 13 }, () => randomUUID());
const feed = (n: number) => `Feed ${String(n + 1).padStart(2, "0")}`;
/** A Tray with a Sink in it, a Shed beside it, and thirteen feeds into the Sink, two more than there is room for. */
const FED: Operation[] = [
  node(TRAY, "Tray", 0, 0),
  node(SHED, "Shed", 400, 0),
  node(SINK, "Sink", 0, 0, TRAY),
  node(TAP, "Tap", 0, 240, TRAY),
  edge(TRAY, SHED, "lends"),
  ...feeds.flatMap((id, n) => [node(id, feed(n), 800, n * 100), edge(id, SINK, `run ${n + 1}`)]),
];
const more = (page: Page) => card(page, "2 more, outside Tray");

test.describe("a row", () => {
  test("of a node's own connections goes to the other end, and says where that is", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    await card(page, "Database").click();
    const own = list(page, "Connections");

    expect(await labels(goes(own))).toEqual([
      "From Laptop, at the top: queries",
      "From Web app, in Rack / Server: reads",
      "To Backup, at the top: dumps",
    ]);
    await expect(goes(own).nth(1)).toContainText("in Rack / Server");
    await goes(own).nth(0).click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Laptop")).toHaveClass(/selected/);
  });

  test("has a second button that shows the connection, reached by Tab", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);
    await card(page, "Database").click();
    const row = goes(list(page, "Connections")).filter({ hasText: "dumps" });

    await row.focus();
    await page.keyboard.press("Tab");
    const second = panel(page).getByRole("button", { name: "Show the connection from Database to Backup, at the top: dumps" });
    await expect(second).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press("Enter");

    await expect(connection(page, "Server / Database to Backup: dumps").or(connection(page, "Database to Backup: dumps"))).toHaveClass(/selected/);
    await expect(panel(page)).toHaveAccessibleName("Database to Backup");
  });

  test("from inside goes to the end outside the node, with the near end's place too", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Rack, 2 inside").click();
    const inside = list(page, "From inside");

    expect(await labels(goes(inside))).toEqual([
      "From Laptop, at the top, to Database, in Server: queries",
      "From Router, at the top, to Switch: uplink",
      "From Laptop, at the top, to Web app, in Server: browses",
      "From Database, in Server, to Backup, at the top: dumps",
    ]);
    await goes(inside).filter({ hasText: "dumps" }).click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Backup")).toHaveClass(/selected/);
    await expect(card(page, "Backup")).toBeFocused();
  });

  test("of the connections not shown here goes to the other end", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, FED);
    await page.getByRole("button", { name: "1 connection of Tray itself is not shown here" }).click();

    await goes(list(page, "Connections")).and(panel(page).getByRole("button", { name: "From Tray to Shed, at the top: lends" })).click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Shed")).toHaveClass(/selected/);
  });

  test("of an N more card goes to the node behind it", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, FED);
    await more(page).click();
    const found = list(page, "Connections");

    expect(await labels(goes(found))).toEqual([
      `From ${feed(11)}, at the top, to Sink: run 12`,
      `From ${feed(12)}, at the top, to Sink: run 13`,
    ]);
    await goes(found).first().click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, feed(11))).toHaveClass(/selected/);
  });

  test("of a line of several goes to the node at the other end", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await clickLine(combined(page, 2, "Laptop to Rack"));
    const selected = list(page, "Selected connections");

    expect(await labels(goes(selected))).toEqual([
      "From Laptop to Database, in Rack / Server: queries",
      "From Laptop to Web app, in Rack / Server: browses",
    ]);
    await goes(selected).filter({ hasText: "browses" }).click();

    await expect(page).toHaveURL(layer(model, ID.server));
    await expect(card(page, "Web app")).toHaveClass(/selected/);
  });

  test("is gone to once by a double click", async ({ page, seed }) => {
    // Each of the two lists the other, so that a second click would come back.
    const model = await openRack(page, seed, ID.server);
    await card(page, "Database").click();
    const row = goes(list(page, "Connections")).filter({ hasText: "reads" });

    await row.dblclick();

    await expect(card(page, "Web app")).toHaveClass(/selected/);
    await page.waitForTimeout(300);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card(page, "Web app")).toHaveClass(/selected/);
    await expect(page).toHaveURL(layer(model, ID.server));
  });

  test("has the same arrow in the list of an N more card as in that of its line", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, FED);
    await more(page).click();
    expect(await arrows(list(page, "Connections"))).toEqual(["left", "left"]);

    await shows(list(page, "Connections")).first().click();

    const selected = list(page, "Selected connections");
    await expect(goes(selected)).toHaveCount(2);
    expect(await arrows(selected)).toEqual(["left", "left"]);
    await expect(selected.locator("[aria-current]")).toContainText("run 12");
  });

  test("of two connections with the same names differs by where", async ({ page, seed }) => {
    const [a, b, one, two, store] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await openRack(page, seed, undefined, [
      node(a, "Cabinet", 0, 0),
      node(one, "Top shelf", 0, 0, a),
      node(two, "Low shelf", 0, 200, a),
      node(b, "Port", 0, 0, one),
      node(SINK, "Port", 0, 0, two),
      node(store, "Store", 500, 0),
      edge(b, store),
      edge(SINK, store),
    ]);
    await clickLine(combined(page, 2, "Cabinet to Store"));

    expect((await labels(goes(list(page, "Selected connections")))).sort()).toEqual([
      "From Port, in Cabinet / Low shelf, to Store, at the top",
      "From Port, in Cabinet / Top shelf, to Store, at the top",
    ]);
    await card(page, "Store").click();
    expect((await labels(goes(list(page, "Connections")))).sort()).toEqual([
      "From Port, in Cabinet / Low shelf",
      "From Port, in Cabinet / Top shelf",
    ]);
  });
});

const items = (page: Page) => page.getByRole("menuitem");

test.describe("the menu of a line", () => {
  test("goes to each end, renames, and has Delete apart", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await clickLine(connection(page, "Router to Rack / Switch: uplink"), "right");

    await expect(items(page)).toHaveText([/^Go to Router/, /^Go to Switch/, /^Rename/, /^Delete/]);
    await expect(page.getByRole("menu").getByRole("separator")).toHaveCount(1);
    await items(page).filter({ hasText: "Go to Switch" }).click();

    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(card(page, "Switch")).toHaveClass(/selected/);
    await expect(card(page, "Switch")).toBeFocused();
  });

  test("Rename takes the keyboard to the name, by the keyboard too", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    const line = connection(page, "Router to Rack / Switch: uplink");
    await line.focus();
    await page.keyboard.press("Shift+F10");
    await expect(items(page)).toHaveCount(4);
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await expect(items(page).filter({ hasText: "Rename" })).toBeFocused();

    await page.keyboard.press("Enter");

    await expect(panel(page).getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.type("cable");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await seed.read(model)).edges.filter(({ name }) => name === "cable")).toHaveLength(1);
  });

  test("of several goes to each card, and lists its connections", async ({ page, seed }) => {
    await openRack(page, seed);
    await clickLine(combined(page, 2, "Laptop to Rack"), "right");

    await expect(items(page)).toHaveText([/^Go to Laptop/, /^Go to Rack/, /^List connections/, /^Delete/]);
    await expect(page.getByRole("menu").getByRole("separator")).toHaveCount(1);
    await items(page).filter({ hasText: "List connections" }).click();

    await expect(list(page, "Selected connections")).toBeVisible();
  });

  test("goes to an outside end where it is", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    await clickLine(connection(page, "Laptop to Web app: browses"), "right");

    await items(page).filter({ hasText: "Go to Laptop" }).click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Laptop")).toHaveClass(/selected/);
  });

  test("has no Go to for a card that stands for several", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, FED);
    await clickLine(combined(page, 2, "2 more to Sink"), "right");

    await expect(items(page)).toHaveText([/^Go to Sink/, /^List connections/, /^Delete/]);
  });

  test("tells two ends of the same name apart", async ({ page, seed }) => {
    const [a, b, one, two] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await openRack(page, seed, undefined, [
      node(a, "Cabinet", 0, 0),
      node(b, "Desk", 500, 0),
      node(one, "Port", 0, 0, a),
      node(two, "Port", 0, 0, b),
      edge(one, two),
    ]);
    await clickLine(connection(page, "Cabinet / Port to Desk / Port"), "right");

    await expect(items(page)).toHaveText([/^Go to Port, in Cabinet/, /^Go to Port, in Desk/, /^Rename/, /^Delete/]);
  });

  test("opens by a long press", async ({ browser, stack, seed }) => {
    const context = await browser.newContext({ baseURL: stack.url, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await openRack(page, seed);
    const touch = await finger(page);
    await touch.down(await pointOn(connection(page, "Router to Rack / Switch: uplink")));
    await expect(items(page)).toHaveText([/^Go to Router/, /^Go to Switch/, /^Rename/, /^Delete/]);
    await touch.up();
    await context.close();
  });
});

test.describe("the panel of a line", () => {
  test("is called by its ends, which stand above the name", async ({ page, seed }) => {
    await openRack(page, seed);
    await clickLine(connection(page, "Router to Rack / Switch: uplink"));

    await expect(panel(page)).toHaveAccessibleName("Router to Switch");
    const to = await panel(page).getByRole("button", { name: "To: Switch, in Rack" }).boundingBox();
    const name = await panel(page).getByRole("textbox", { name: "Name" }).boundingBox();
    expect(to!.y + to!.height).toBeLessThanOrEqual(name!.y);
  });

  test("of several is called by its cards, which stand above what it says", async ({ page, seed }) => {
    await openRack(page, seed);
    await clickLine(combined(page, 2, "Laptop to Rack"));

    await expect(panel(page)).toHaveAccessibleName("Laptop to Rack");
    const end = await panel(page).getByRole("button", { name: "To: Rack" }).boundingBox();
    const said = await panel(page).locator("p").first().boundingBox();
    expect(end!.y + end!.height).toBeLessThanOrEqual(said!.y);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`has its ends in view on a phone, and buttons big enough for a finger, ${colorScheme}`, async ({ browser, stack, seed }) => {
      const context = await browser.newContext({ baseURL: stack.url, colorScheme, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const long = "Warehouse gateway with a very long name that goes on";
      const [a, b] = [randomUUID(), randomUUID()];
      await openRack(page, seed, undefined, [node(a, long, 0, 0), node(b, `${long} too`, 0, 300), edge(a, b, "link")]);
      const touch = await finger(page);
      await touch.tap(await pointOn(connection(page, `${long} to ${long} too: link`)));

      await expect(panel(page)).toHaveAccessibleName(`${long} to ${long} too`);
      await expect(panel(page).getByRole("button", { name: `From: ${long}`, exact: true })).toBeInViewport({ ratio: 1 });
      await expect(panel(page).getByRole("button", { name: `To: ${long} too` })).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: `/tmp/flowlists/phone-edge-${colorScheme}.png` });
      await panel(page).getByRole("button", { name: `To: ${long} too` }).tap();
      const second = await shows(list(page, "Connections")).first().boundingBox();
      expect(second!.width).toBeGreaterThanOrEqual(44);
      expect(second!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: `/tmp/flowlists/phone-list-${colorScheme}.png` });
      await expectAccessible(page);
      await context.close();
    });
  }
});
