// The cards for what is outside a layer, under a finger.
import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, ID, node, openRack, RACK } from "./rack.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

const OPERATIONS = [...RACK, node(randomUUID(), "Disk", 0, 0, ID.backup)];
const BACKUP = "Backup, 1 inside, outside Server";

const layer = (model: string, node?: string) => new RegExp(`/models/${model}${node ? `/${node}` : ""}$`);
const panel = (page: Page) => page.getByRole("complementary");

async function openFitted(page: Page, seed: Parameters<typeof openRack>[1]) {
  const model = await openRack(page, seed, ID.server, OPERATIONS);
  await page.getByRole("button", { name: "Zoom to fit" }).tap();
  await page.waitForTimeout(500);
  return model;
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`a tap shows an outside card's details, in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    const model = await openFitted(page, seed);

    await card(page, BACKUP).tap();

    await expect(panel(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Backup");
    await expect(panel(page).getByRole("button", { name: "Show where it is" })).toBeVisible();
    await expect(page).toHaveURL(layer(model, ID.server));
    await expectAccessible(page);
  });
}

test("an empty node says so above the panel that its details are in", async ({ page, seed }) => {
  await openRack(page, seed, ID.switch);
  const said = page.getByText("Nothing is inside Switch yet.");
  await expect(panel(page).getByRole("button", { name: "From Router, at the top: uplink" })).toBeAttached();
  await expect(said).toBeVisible();
  await expect
    .poll(async () => {
      const [hint, sheet] = [await said.boundingBox(), await panel(page).boundingBox()];
      return sheet!.y - hint!.y - hint!.height;
    })
    .toBeGreaterThan(0);
});
