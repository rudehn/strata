// Back on a phone, where the panel is a sheet over the bottom of the canvas.
import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, edge, ID, node, openRack, RACK } from "./rack.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

test("Back gives the selection, the sheet's scroll and the view as they were left", async ({ page, seed }) => {
  const clients = Array.from({ length: 12 }, (_, n) => {
    const id = randomUUID();
    return [node(id, `Client ${n + 10}`, n * 200, 600), edge(id, ID.web, "calls")];
  }).flat();
  const model = await openRack(page, seed, ID.server, [...RACK, ...clients]);
  const panel = page.getByRole("complementary");
  const body = page.locator('[data-slot="side-panel-body"]');
  const view = () => page.locator(".react-flow__viewport").evaluate((it) => (it as HTMLElement).style.transform);
  await page.getByRole("button", { name: "Zoom to fit" }).tap();
  await page.waitForTimeout(500);
  await card(page, "Web app").tap();
  const row = panel.getByRole("button", { name: "From Client 18, at the top: calls" });
  await row.scrollIntoViewIfNeeded();
  const scroll = await body.evaluate((it) => it.scrollTop);
  expect(scroll).toBeGreaterThan(50);
  // Once the view has made room for the sheet.
  await page.waitForTimeout(800);
  const left = await view();
  await row.tap();
  await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
  await expect(panel.getByRole("textbox", { name: "Name" })).toHaveValue("Client 18");

  await page.goBack();

  await expect(panel.getByRole("textbox", { name: "Name" })).toHaveValue("Web app");
  await expect.poll(() => body.evaluate((it) => it.scrollTop)).toBe(scroll);
  await page.waitForTimeout(800);
  expect(await view()).toBe(left);
});
