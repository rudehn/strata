// One edit the server refuses must not take the other unsaved ones with it.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, node, openRack } from "./rack.ts";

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
