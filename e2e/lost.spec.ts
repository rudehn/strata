// One edit the server refuses must not take the other unsaved ones with it.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, node, openRack } from "./rack.ts";

const status = (page: Page) => page.getByRole("main").getByRole("status");
// The one in the node, not the panel's.
const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const toasts = (page: Page) => page.locator("[data-toast]:not([data-ending-style])");
const lostToast = (page: Page) => toasts(page).filter({ hasText: "not saved" });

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
  await expect(lostToast(page)).toHaveCount(1);
  await expect(lostToast(page)).toContainText("Something a change was about has been deleted.");
  await expect(lostToast(page)).toContainText("This change was not saved: “Rename Printer to Plotter”.");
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
  await expect(lostToast(page)).toHaveCount(1);
  await expect(lostToast(page)).toContainText("This change was not saved: “Rename Disk to Tape”.");
  await expect(card(page, "Scanner")).toBeVisible();
  await expect(card(page, "Desk")).toBeVisible();
  expect(names(await seed.read(id))).toEqual(["Desk", "Scanner"]);
});
