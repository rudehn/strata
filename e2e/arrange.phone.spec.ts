// Arranging on a phone, by touch.
import { devices } from "@playwright/test";
import { bar, button, open } from "./arranging.ts";
import { expect, test } from "./fixtures.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

test("a layout that failed is said with a button as easy to hit as the rest", async ({ page, seed, problems }) => {
  problems.allow(/Failed to load resource/);
  await open(page, seed);
  await page.context().route("**/layoutWorker-*.js", (route) => route.abort("connectionreset"));

  await button(page).tap();

  await expect(bar(page).getByRole("status")).toHaveText("The layout could not be worked out.");
  const again = (await bar(page).getByRole("button", { name: "Try again" }).boundingBox())!;
  expect(again.height).toBeGreaterThanOrEqual(44);
});
