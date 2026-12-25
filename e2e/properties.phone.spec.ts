import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Operation, Properties } from "@strata/core";
import { expect, test, zoomToFit } from "./fixtures.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

const API = randomUUID();

const properties: Properties = Object.fromEntries(
  Array.from({ length: 30 }, (_, index) => [
    `property ${String(index + 1).padStart(2, "0")}`,
    { kind: "text", value: index === 29 ? "the last value, which is long enough to take two lines here" : "value" },
  ]),
);

const nodeAt = (id: string, name: string, y: number, own: Properties = {}): Operation => ({
  op: "addNode",
  node: { id, parentId: null, type: "service", name, description: "", properties: own, x: 0, y, width: 184, height: 64 },
});

test("a tap shows a low sheet with everything in it, above which the node stays in sight", async ({ page, seed }) => {
  const { id } = await seed.model("Shop");
  await seed.change(id, [nodeAt(randomUUID(), "Web", 0), nodeAt(API, "API", 900, properties)]);
  await page.goto(`/models/${id}`);
  const api = page.getByRole("group", { name: "API, service" });
  const sheet = page.getByRole("complementary", { name: "Node" });
  await zoomToFit(page);

  await api.tap();

  await expect(sheet).toBeVisible();
  const view = page.viewportSize()!;
  await expect
    .poll(async () => {
      const [picked, over] = [(await api.boundingBox())!, (await sheet.boundingBox())!];
      return over.y - (picked.y + picked.height);
    })
    .toBeGreaterThanOrEqual(15);
  const over = (await sheet.boundingBox())!;
  expect(over.width).toBe(view.width);
  expect(over.height).toBeLessThanOrEqual(view.height / 2);
  await expect(sheet.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("API");
  await expect(sheet.getByRole("combobox", { name: "Type" })).toHaveValue("service");
  const last = sheet.getByRole("textbox", { name: "property 30", exact: true });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await last.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(view.width);

  await sheet.getByRole("button", { name: "Close" }).tap();
  await expect(sheet).toHaveCount(0);
});

test("a reason is brought into view above the edge of the sheet", async ({ page, seed }) => {
  const { id } = await seed.model("Shop");
  await seed.change(id, [nodeAt(API, "API", 0, properties)]);
  await page.goto(`/models/${id}`);
  await page.getByRole("group", { name: "API, service" }).tap();
  const sheet = page.getByRole("complementary", { name: "Node" });
  await sheet.getByRole("button", { name: "Add property" }).tap();
  const field = sheet.getByRole("combobox", { name: "New property name" });

  await field.fill("property 01");
  await field.press("Enter");

  await expect(sheet.getByRole("alert")).toBeInViewport({ ratio: 1 });
});
