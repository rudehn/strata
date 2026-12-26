// Where going back and forward meets the lists, the menu of a line, and the cards for what is outside.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test, zoomToFit } from "./fixtures.ts";
import { card, connection, edge, ID, node, openRack, RACK } from "./rack.ts";

const panel = (page: Page) => page.getByRole("complementary");
const body = (page: Page) => page.locator('[data-slot="side-panel-body"]');
const nameField = (page: Page) => panel(page).getByRole("textbox", { name: "Name" });
const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((it) => (it as HTMLElement).style.transform);
const at = (model: string, layer?: string) => new RegExp(`/models/${model}${layer ? `/${layer}` : ""}$`);
const middle = async (page: Page, name: string) => {
  const box = (await card(page, name).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The rack, with enough calling the Web app for some of it to be behind "N more". */
const BUSY = [
  ...RACK,
  ...Array.from({ length: 24 }, (_, n) => {
    const id = randomUUID();
    return [node(id, `Client ${n + 10}`, n * 200, 600), edge(id, ID.web, "calls")];
  }).flat(),
];

for (const [what, name] of [
  ["a row", /^From Client \d+, at the top, to Web app: calls$/],
  ["the button that shows the connection", /^Show the connection from Client \d+/],
] as const) {
  test(`Back after ${what} of a list gives the list as it was`, async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server, BUSY);
    await zoomToFit(page);
    await page.locator(".react-flow__node-more").first().click();
    const list = panel(page).getByRole("list", { name: "Connections", exact: true });
    const row = list.getByRole("button", { name }).last();
    await row.scrollIntoViewIfNeeded();
    const scroll = await body(page).evaluate((it) => it.scrollTop);
    const rows = await list.getByRole("button").count();

    await row.click();
    // The row goes to the node, at the top; the other button shows the connection where the list was.
    if (what === "a row") await expect(page).toHaveURL(at(model));
    else await expect(panel(page).getByRole("list", { name: "Selected connections" })).toBeVisible();
    await page.goBack();

    await expect(page).toHaveURL(at(model, ID.server));
    await expect(list.getByRole("button")).toHaveCount(rows);
    await expect.poll(() => body(page).evaluate((it) => it.scrollTop)).toBe(scroll);
    await expect(page.locator(".react-flow__node-more.selected")).toHaveCount(1);
  });
}

test("Back after Go to in the menu of a line gives the layer with the line selected", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  const line = connection(page, "Laptop to Web app: browses");
  await line.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Go to Laptop" }).click();
  await expect(page).toHaveURL(at(model));
  await expect(nameField(page)).toHaveValue("Laptop");

  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.server));
  await expect(line).toHaveClass(/selected/);
  await expect(nameField(page)).toHaveValue("browses");
});

test("Delete in the menu of a line that the keyboard opened deletes it", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  await connection(page, "Laptop to Web app: browses").focus();
  await page.keyboard.press("Shift+F10");

  await page.getByRole("menuitem", { name: "Delete" }).click();

  await expect.poll(async () => (await seed.read(model)).edges.length).toBe(4);
});

for (const looked of [false, true]) {
  test(`a connection is dragged between two outside cards at their round ends${looked ? ", one looked at" : ""}`, async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    const laptop = card(page, "Laptop, outside Server");
    if (looked) {
      await laptop.click();
      await expect(nameField(page)).toHaveValue("Laptop");
      // With the panel beside it the canvas is narrower, and both cards are to be on it.
      await page.getByRole("button", { name: "Zoom to fit" }).click();
      await page.waitForTimeout(800);
    }
    const seen = await view(page);
    await laptop.hover();
    const from = (await laptop.locator('[data-handleid="right"]').boundingBox())!;
    const to = (await card(page, "Backup, outside Server").boundingBox())!;

    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    // Well into the round end.
    await page.mouse.move(to.x + to.width - 8, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();

    await expect(page.getByText("Connected Laptop to Backup")).toBeVisible();
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
    await page.waitForTimeout(800);
    expect(await view(page)).toBe(seen);
    if (looked) await expect(nameField(page)).toHaveValue("Laptop");
    else await expect(panel(page)).toHaveCount(0);
  });
}

test("a drag by the body of an outside card onto another makes nothing", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  const [from, to] = [await middle(page, "Laptop, outside Server"), await middle(page, "Backup, outside Server")];

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();

  await page.waitForTimeout(800);
  await expect(panel(page)).toHaveCount(0);
  expect((await seed.read(model)).edges).toHaveLength(5);
});

test("C is about the outside card looked at, and about a card of the layer that has the keyboard", async ({ page, seed }) => {
  await openRack(page, seed, ID.server);
  await card(page, "Laptop, outside Server").click();
  await expect(nameField(page)).toHaveValue("Laptop");
  const picker = page.getByRole("dialog", { name: "Connect to…" });

  await page.keyboard.press("c");
  await expect(picker).toContainText("Laptop");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await card(page, "Database").focus();
  await page.keyboard.press("c");

  await expect(picker).toContainText("Database");
});

test("a list of over 50 rows opened in full comes back in full, and scrolled as it was", async ({ page, seed }) => {
  const many = Array.from({ length: 70 }, (_, n) => {
    const id = randomUUID();
    return [node(id, `Client ${n + 10}`, (n % 10) * 200, 600 + Math.floor(n / 10) * 100), edge(id, ID.web, "calls")];
  }).flat();
  const model = await openRack(page, seed, ID.server, [...RACK, ...many]);
  await zoomToFit(page);
  await page.locator(".react-flow__node-more").first().click();
  const rows = panel(page).getByRole("list", { name: "Connections", exact: true }).getByRole("listitem");
  await expect(rows).toHaveCount(50);
  await panel(page).getByRole("button", { name: /^Show all/ }).click();
  const all = await rows.count();
  expect(all).toBeGreaterThan(50);
  const last = rows.last().getByRole("button").first();
  await last.scrollIntoViewIfNeeded();
  const scroll = await body(page).evaluate((it) => it.scrollTop);

  await last.click();
  await expect(page).toHaveURL(at(model));
  await page.goBack();

  await expect(rows).toHaveCount(all);
  await expect.poll(() => body(page).evaluate((it) => it.scrollTop)).toBe(scroll);
});
