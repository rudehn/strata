// One edit the server refuses must not take the other unsaved ones with it.
import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, node, openRack } from "./rack.ts";
import type { Seeding } from "./rack.ts";

const status = (page: Page) => page.getByRole("main").getByRole("status");
// The one in the node, not the panel's.
const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const lost = (page: Page) => page.getByRole("alert").filter({ hasText: "not saved" });
const dismiss = (page: Page) => page.getByRole("button", { name: "Dismiss" });

async function rename(page: Page, from: string, to: string): Promise<void> {
  await card(page, from).click();
  await page.keyboard.press("Enter");
  await nameField(page).fill(to);
  await nameField(page).press("Enter");
  await expect(card(page, to)).toBeVisible();
}

async function add(page: Page, name: string): Promise<void> {
  // With nothing selected, so that the new node goes where there is room.
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  await nameField(page).fill(name);
  await nameField(page).press("Enter");
  await expect(card(page, name)).toBeVisible();
}

const names = (model: { nodes: { name: string }[] }) => model.nodes.map(({ name }) => name).sort();

test("an edit of a node deleted elsewhere is the only one lost", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  const [gone, other] = [randomUUID(), randomUUID()];
  const id = await openRack(page, seed, undefined, [node(gone, "Printer", 0, 0), node(other, "Other", 320, 0)]);

  await context.setOffline(true);
  await rename(page, "Printer", "Plotter");
  await rename(page, "Other", "Scanner");
  await add(page, "Desk");
  await seed.change(id, [{ op: "removeNode", id: gone }]);
  await context.setOffline(false);

  await expect(status(page)).toHaveText("Saved");
  await expect(lost(page)).toHaveCount(1);
  await expect(lost(page)).toContainText("Something a change was about has been deleted.");
  await expect(lost(page)).toContainText("This change was not saved: “Rename Printer to Plotter”.");
  await expect(card(page, "Scanner")).toBeVisible();
  await expect(card(page, "Desk")).toBeVisible();
  await expect(card(page, "Plotter")).toHaveCount(0);
  expect(names(await seed.read(id))).toEqual(["Desk", "Scanner"]);
});

test("deleting what was already deleted elsewhere is not lost work", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  const [gone, other] = [randomUUID(), randomUUID()];
  const id = await openRack(page, seed, undefined, [node(gone, "Printer", 0, 0), node(other, "Other", 320, 0)]);

  await context.setOffline(true);
  await card(page, "Printer").click();
  await page.keyboard.press("Delete");
  await expect(card(page, "Printer")).toHaveCount(0);
  // Saved after it, so that once this is, the deletion has been answered.
  await rename(page, "Other", "Scanner");
  await seed.change(id, [{ op: "removeNode", id: gone }]);
  const read = page.waitForResponse((response) => response.url().endsWith(`/api/models/${id}`) && response.request().method() === "GET");
  await context.setOffline(false);

  await read;
  await expect(status(page)).toHaveText("Saved");
  await expect(card(page, "Scanner")).toBeVisible();
  // Time for what follows the read of the model, which is what would tell of a loss.
  await page.waitForTimeout(500);
  await expect(lost(page)).toHaveCount(0);
  expect(names(await seed.read(id))).toEqual(["Scanner"]);
});

test("an undo that cannot be done takes only the edit that needs it", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|409|422/);
  const [shelf, disk, other] = [randomUUID(), randomUUID(), randomUUID()];
  const id = await openRack(page, seed, shelf, [
    node(shelf, "Shelf", 0, 0),
    node(disk, "Disk", 0, 0, shelf),
    node(other, "Other", 320, 0),
  ]);
  await card(page, "Disk").click();
  await page.keyboard.press("Delete");
  await expect(card(page, "Disk")).toHaveCount(0);
  await expect(status(page)).toHaveText("Saved");

  await context.setOffline(true);
  await seed.change(id, [{ op: "removeNode", id: shelf }]);
  await page.keyboard.press("ControlOrMeta+z");
  await rename(page, "Disk", "Tape");
  await page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("link", { name: "Home" }).click();
  await rename(page, "Other", "Scanner");
  await add(page, "Desk");
  await context.setOffline(false);

  await expect(status(page)).toHaveText("Saved");
  await expect(lost(page)).toHaveCount(1);
  await expect(lost(page)).toContainText("This change was not saved: “Rename Disk to Tape”.");
  await expect(card(page, "Scanner")).toBeVisible();
  await expect(card(page, "Desk")).toBeVisible();
  expect(names(await seed.read(id))).toEqual(["Desk", "Scanner"]);
});

test("what was lost stays in one alert until it is dismissed", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  const [printer, fax, shelf] = [randomUUID(), randomUUID(), randomUUID()];
  const id = await openRack(page, seed, undefined, [
    node(printer, "Printer", 0, 0),
    node(fax, "Fax", 0, 120),
    node(shelf, "Shelf", 320, 0),
  ]);
  const lose = async (node: string, from: string, to: string) => {
    await context.setOffline(true);
    await rename(page, from, to);
    await seed.change(id, [{ op: "removeNode", id: node }]);
    await context.setOffline(false);
    await expect(status(page)).toHaveText("Saved");
  };
  await lose(printer, "Printer", "Plotter");
  await lose(fax, "Fax", "Telex");

  await expect(lost(page)).toHaveCount(1);
  await expect(lost(page)).toContainText("“Rename Printer to Plotter”.");
  await expect(lost(page)).toContainText("“Rename Fax to Telex”.");
  await card(page, "Shelf").dblclick();
  await expect(card(page, "Shelf")).toHaveCount(0);
  await expect(lost(page)).toBeVisible();
  await expectAccessible(page);
  // Longer than a message that goes by itself would stay.
  await page.waitForTimeout(10_000);
  await expect(lost(page)).toBeVisible();

  // Work goes on beside it.
  await add(page, "Desk");
  await expect(status(page)).toHaveText("Saved");
  await page.getByRole("button", { name: "Details" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dismiss(page)).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(lost(page)).toHaveCount(0);
  await expect(page.locator("[data-canvas]")).toBeFocused();
});

test("a sign-in gateway that answers in JSON loses nothing", async ({ page, seed, problems }) => {
  problems.allow(/401/);
  const id = await openRack(page, seed, undefined, [node(randomUUID(), "Printer", 0, 0)]);
  await page.route(
    "**/changes",
    (route) => route.fulfill({ status: 401, json: { statusCode: 401, error: "Unauthorized", message: "Sign in." } }),
    { times: 1 },
  );

  await add(page, "Desk");

  await expect(status(page)).toHaveText("Saved");
  await expect(lost(page)).toHaveCount(0);
  await expect(card(page, "Desk")).toBeVisible();
  expect(names(await seed.read(id))).toEqual(["Desk", "Printer"]);
});

/** A model with a node to lose a rename of, and two that stay. */
async function openThree(page: Page, seed: Seeding) {
  const [printer, desk, chair] = [randomUUID(), randomUUID(), randomUUID()];
  const id = await openRack(page, seed, undefined, [
    node(printer, "Printer", 0, 0),
    node(desk, "Desk", 320, 0),
    node(chair, "Chair", 320, 240),
  ]);
  return { id, printer, desk, chair };
}

async function box(of: Locator) {
  const bounds = await of.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

test("says on another page that changes were lost, and leads to them", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  const { id, printer } = await openThree(page, seed);
  await context.setOffline(true);
  await rename(page, "Printer", "Plotter");
  await page.getByRole("link", { name: "Strata" }).click();
  await seed.change(id, [{ op: "removeNode", id: printer }]);
  await context.setOffline(false);

  const said = page.locator("[data-toast]").filter({ hasText: "Some changes to “Home” were not saved." });
  await expect(said).toBeVisible();
  await said.getByRole("button", { name: "Open" }).click();

  await expect(page).toHaveURL(new RegExp(`/models/${id}$`));
  await expect(lost(page)).toContainText("“Rename Printer to Plotter”.");
  await expect(said).toHaveCount(0);
});

test("a model deleted and restored with nothing unsaved claims no loss", async ({ page, seed, problems }) => {
  problems.allow(/404/);
  const { id } = await openThree(page, seed);
  await seed.trash(id);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("main").getByRole("link", { name: "Open the trash" }).click();
  await page.getByRole("button", { name: /^Restore/ }).click();
  await page.getByRole("link", { name: "Strata" }).click();
  await page.getByRole("link", { name: "Home" }).click();

  await expect(card(page, "Printer")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a restored model keeps what was lost, without saying it is deleted", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|404/);
  const { id } = await openThree(page, seed);
  await context.setOffline(true);
  await rename(page, "Printer", "Plotter");
  await seed.trash(id);
  await context.setOffline(false);
  await expect(page.getByRole("heading", { name: "This model is in the trash" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Open the trash" }).click();
  await page.getByRole("button", { name: /^Restore/ }).click();
  await page.getByRole("link", { name: "Strata" }).click();
  await page.getByRole("link", { name: "Home" }).click();

  await expect(card(page, "Printer")).toBeVisible();
  await expect(lost(page)).toContainText("“Rename Printer to Plotter”.");
  await expect(lost(page)).not.toContainText("has been deleted");
});

test("shows what was lost under an address in capitals", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  const { id, printer } = await openThree(page, seed);
  // Opened under capitals, and come back to by the list's own link.
  await page.goto(`/models/${id.toUpperCase()}`);
  await expect(card(page, "Printer")).toBeVisible();
  await page.getByRole("link", { name: "Strata" }).click();
  await page.getByRole("link", { name: "Home" }).click();
  await context.setOffline(true);
  await rename(page, "Printer", "Plotter");
  await seed.change(id, [{ op: "removeNode", id: printer }]);
  await context.setOffline(false);

  await expect(lost(page)).toContainText("“Rename Printer to Plotter”.");
});

for (const [width, height] of [[1280, 720], [390, 740]] as const) {
  test(`the alert moves nothing on the canvas, also during a drag, at ${width} px`, async ({ page, seed, context, problems }) => {
    problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
    await page.setViewportSize({ width, height });
    const { id, printer } = await openThree(page, seed);
    await context.setOffline(true);
    await rename(page, "Printer", "Plotter");
    await seed.change(id, [{ op: "removeNode", id: printer }]);
    await page.keyboard.press("Escape");
    const chair = card(page, "Chair");
    const still = await box(card(page, "Desk"));
    const start = await box(chair);
    const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 40, { steps: 5 });
    const held = await box(chair);

    await context.setOffline(false);
    await expect(lost(page)).toBeVisible();

    expect(await box(chair)).toEqual(held);
    expect((await box(card(page, "Desk"))).y).toBe(still.y);
    await page.mouse.move(from.x, from.y + 80, { steps: 5 });
    expect(Math.abs((await box(chair)).y - held.y - 40)).toBeLessThanOrEqual(8);
    // It tells a screen reader of each loss as it is added, not of all of them again.
    await expect(lost(page)).toHaveAttribute("aria-atomic", "false");
    // It goes by the keyboard, with the node still held: on a phone, letting go opens the panel a moment later, which
    // moves the view to show the node, so where things are can only be checked before that.
    const dragged = await box(chair);
    await dismiss(page).press("Enter");
    await expect(lost(page)).toHaveCount(0);
    expect(await box(chair)).toEqual(dragged);
    expect((await box(card(page, "Desk"))).y).toBe(still.y);
    await page.mouse.up();
  });
}

test("opening a layer and zooming to fit leave nothing under the alert", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  // Narrow, where the alert is taller than the margin a model is shown with.
  await page.setViewportSize({ width: 390, height: 740 });
  const [printer, shelf] = [randomUUID(), randomUUID()];
  const id = await openRack(page, seed, undefined, [
    node(printer, "Printer", 0, 0),
    node(shelf, "Shelf", 320, 0),
    // Tall enough that all of it fills the canvas from top to bottom.
    node(randomUUID(), "Upper", 0, 0, shelf),
    node(randomUUID(), "Lower", 0, 1200, shelf),
  ]);
  await context.setOffline(true);
  await rename(page, "Printer", "Plotter");
  await seed.change(id, [{ op: "removeNode", id: printer }]);
  await context.setOffline(false);
  await expect(lost(page)).toBeVisible();
  const clear = async () => {
    const alert = await box(lost(page));
    await expect.poll(async () => (await box(card(page, "Upper"))).y).toBeGreaterThanOrEqual(alert.y + alert.height);
  };

  await card(page, "Shelf, 2 inside").dblclick();
  await expect(card(page, "Upper")).toBeVisible();
  await clear();
  await page.mouse.wheel(0, 600);
  await page.getByRole("button", { name: "Zoom to fit" }).click();
  await page.waitForTimeout(400);
  await clear();
});

/** Drags the empty canvas, which takes what is on it along. */
async function pan(page: Page, by: number): Promise<void> {
  const { x, y, height } = await box(page.locator("[data-canvas]"));
  const from = { x: x + 60, y: y + height - 60 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + by, { steps: 5 });
  await page.mouse.up();
}

/** A lost change announced, and the top card panned to where the alert lies over it. */
async function cardUnderAlert(page: Page, seed: Seeding, context: BrowserContext) {
  const [printer, chair, desk] = [randomUUID(), randomUUID(), randomUUID()];
  const id = await openRack(page, seed, undefined, [
    node(printer, "Printer", 0, 0),
    node(chair, "Chair", 320, 0),
    node(desk, "Desk", 320, 240),
  ]);
  await context.setOffline(true);
  await rename(page, "Printer", "Plotter");
  await seed.change(id, [{ op: "removeNode", id: printer }]);
  await context.setOffline(false);
  await expect(lost(page)).toBeVisible();
  await page.keyboard.press("Escape");
  const alert = await box(lost(page));
  const at = await box(card(page, "Chair"));
  await pan(page, alert.y + alert.height / 2 - (at.y + at.height / 2));
  const under = await box(card(page, "Chair"));
  expect(under.y).toBeLessThan(alert.y + alert.height);
  return { id, over: { x: under.x + under.width / 2, y: under.y + under.height / 2 } };
}

test("Tab to a card under the alert brings it out", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  await cardUnderAlert(page, seed, context);

  await dismiss(page).focus();
  await page.keyboard.press("Tab");
  await expect(card(page, "Chair")).toBeFocused();

  const alert = await box(lost(page));
  await expect.poll(async () => (await box(card(page, "Chair"))).y).toBeGreaterThanOrEqual(alert.y + alert.height);
});

test("a connection let go on the alert connects nothing", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED|422/);
  const { id, over } = await cardUnderAlert(page, seed, context);
  await card(page, "Desk").hover();
  const dot = card(page, "Desk").locator('[data-handleid="top"]');
  await expect(dot).toHaveCSS("opacity", "1");
  const from = await box(dot);

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(over.x, over.y, { steps: 10 });
  await page.mouse.up();
  // Sent after it, so that once this is saved a connection would have been too.
  await add(page, "Shelf");
  await expect(status(page)).toHaveText("Saved");

  expect((await seed.read(id)).edges).toEqual([]);
});
