import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";

const MODEL_URL = /\/models\/[0-9a-f-]{36}$/;

const addNode = (name: string, id: string = randomUUID()): Operation => ({
  op: "addNode",
  node: {
    id,
    parentId: null,
    type: "service",
    name,
    description: "",
    properties: {},
    x: 0,
    y: 0,
    width: 184,
    height: 64,
  },
});

/** Two nodes joined by one edge. */
function pair(): Operation[] {
  const [source, target] = [randomUUID(), randomUUID()];
  const edge = { id: randomUUID(), sourceId: source, targetId: target, type: "", name: "", properties: {} };
  return [addNode("Web", source), addNode("Ledger", target), { op: "addEdge", edge }];
}

const rows = (page: Page) => page.getByRole("main").getByRole("listitem");

async function choose(page: Page, model: string, action: string): Promise<void> {
  await page.getByRole("button", { name: `Actions for ${model}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("explains what a model is when there are none, and opens the first one made", async ({ page, seed }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No models yet" })).toBeVisible();
  await expect(page.getByText(/A model is a map of a system/)).toBeVisible();

  await page.getByRole("button", { name: "New model" }).click();
  const dialog = page.getByRole("dialog", { name: "New model" });
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Give the model a name.");

  await dialog.getByLabel("Name").fill("  Shop  ");
  await dialog.getByLabel("Description").fill("Where we sell");
  await dialog.getByRole("button", { name: "Create" }).click();

  await expect(page).toHaveURL(MODEL_URL);
  await expect(page.getByRole("heading", { level: 1, name: "Shop" })).toBeVisible();
  expect(await seed.models()).toMatchObject([{ name: "Shop", description: "Where we sell" }]);
});

test("lists name, description, size and last change, newest first", async ({ page, seed }) => {
  const shop = await seed.model("Shop", "Where we sell");
  await seed.model("Payroll");
  await seed.change(shop.id, pair());

  await page.goto("/");

  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toContainText("Shop");
  await expect(rows(page).nth(0)).toContainText("Where we sell");
  await expect(rows(page).nth(0)).toContainText("2 nodes");
  await expect(rows(page).nth(0)).toContainText("1 edge");
  await expect(rows(page).nth(0).locator("time")).toHaveText("just now");
  await expect(rows(page).nth(0).locator("time")).toHaveAttribute("title", /\d{4} at /);
  await expect(rows(page).nth(1)).toContainText("Payroll");
  await expect(rows(page).nth(1)).toContainText("0 nodes");

  await rows(page).nth(0).getByRole("link", { name: "Shop" }).click();
  await expect(page).toHaveURL(MODEL_URL);
  await expect(page.getByRole("heading", { level: 1, name: "Shop" })).toBeVisible();
  await page.goBack();
  await expect(rows(page)).toHaveCount(2);
});

test("renames a model as a recorded change", async ({ page, seed }) => {
  await seed.model("Shop", "Where we sell");
  await page.goto("/");

  await choose(page, "Shop", "Rename");
  const dialog = page.getByRole("dialog", { name: "Rename model" });
  await expect(dialog.getByLabel("Name")).toHaveValue("Shop");
  await expect(dialog.getByLabel("Description")).toHaveValue("Where we sell");
  await dialog.getByLabel("Name").fill("Store");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toBeHidden();
  await expect(rows(page)).toContainText(["Store"]);
  expect(await seed.models()).toMatchObject([{ name: "Store", description: "Where we sell", revision: 1 }]);
});

test("duplicates a model", async ({ page, seed }) => {
  const shop = await seed.model("Shop", "Where we sell");
  await seed.change(shop.id, pair());
  await page.goto("/");

  await choose(page, "Shop", "Duplicate");

  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toContainText("Shop copy");
  await expect(rows(page).nth(0)).toContainText("2 nodes");
});

test("moves a deleted model to the trash, and restores it", async ({ page, seed }) => {
  await seed.model("Shop");
  await page.goto("/");

  await choose(page, "Shop", "Delete");
  const dialog = page.getByRole("dialog", { name: "Delete model?" });
  await expect(dialog).toContainText("Shop");
  await expect(dialog).toContainText("trash for 30 days");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "No models yet" })).toBeVisible();

  await page.getByRole("link", { name: "Trash" }).click();
  await expect(rows(page)).toHaveCount(1);
  const removal = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(removal);
  await expect(rows(page)).toContainText(`Removed for good on ${date}`);

  await page.getByRole("button", { name: "Restore Shop" }).click();
  await expect(page.getByRole("heading", { name: "The trash is empty" })).toBeVisible();
  await page.getByRole("link", { name: "Strata" }).click();
  await expect(rows(page)).toContainText(["Shop"]);
});

test("says the server cannot be reached, and retries", async ({ page, seed, problems }) => {
  await seed.model("Shop");
  problems.allow(/Failed to load resource/);
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/");

  await expect(page.getByRole("alert")).toContainText("Cannot reach the server");
  await page.unroute("**/api/**");
  await page.getByRole("button", { name: "Retry" }).click();

  await expect(rows(page)).toContainText(["Shop"]);
});

test("says when there is no such model or page", async ({ page, problems }) => {
  problems.allow(/status of 404/);
  await page.goto(`/models/${randomUUID()}`);
  await expect(page.getByRole("heading", { name: "There is no such model" })).toBeVisible();

  await page.goto("/nowhere");
  await expect(page.getByRole("heading", { name: "There is no such page" })).toBeVisible();
});

test("keeps the theme picked, from the first paint", async ({ page, problems }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Theme" }).click();
  await page.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // With the app's own script blocked, only the script in the page can set the theme.
  problems.allow(/Failed to load resource/);
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`passes an accessibility check in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "No models yet" })).toBeVisible();
    await expectAccessible(page);

    const shop = await seed.model("Shop", "Where we sell");
    await seed.trash((await seed.model("Old")).id);
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await expectAccessible(page);

    await page.getByRole("button", { name: "Actions for Shop" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    await choose(page, "Shop", "Delete");
    await expectAccessible(page);

    await page.goto("/trash");
    await expect(rows(page)).toHaveCount(1);
    await expectAccessible(page);

    await page.goto(`/models/${shop.id}`);
    await expect(page.getByRole("heading", { name: "Shop" })).toBeVisible();
    await expectAccessible(page);
  });
}

test("fits a phone, however long the names are", async ({ page, seed }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const name = "x".repeat(200);
  const model = await seed.model(name, "A description that goes on. ".repeat(100));
  await seed.trash((await seed.model("y".repeat(200))).id);

  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const path of ["/", "/trash", `/models/${model.id}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("main")).toContainText(path === "/trash" ? "yyy" : "xxx");
    expect(await overflow()).toBe(0);
  }

  await page.goto("/");
  await expect(page.getByRole("button", { name: `Actions for ${name}` })).toBeInViewport();
});

test("works over plain HTTP under a name other than localhost", async ({ page, seed, stack }) => {
  await seed.model("Shop");
  await page.goto(stack.namedUrl);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);

  await choose(page, "Shop", "Rename");
  await page.getByRole("textbox", { name: "Name" }).fill("Store");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(rows(page)).toContainText(["Store"]);
});

test("brings the reason into view when an action far down the list fails", async ({ page, seed, problems }) => {
  await seed.model("Shop");
  for (let n = 1; n <= 12; n += 1) await seed.model(`Model ${n}`);
  problems.allow(/status of 404/);
  await page.goto("/trash");
  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Shop" }).scrollIntoViewIfNeeded();
  // Deleted behind the page's back.
  const [shop] = (await seed.models()).filter((model) => model.name === "Shop");
  await seed.trash(shop!.id);

  await choose(page, "Shop", "Duplicate");

  await expect(page.getByRole("alert")).toBeInViewport();
});

test("marks the Trash link while on the trash", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "Trash" });
  await expect(link).not.toHaveAttribute("aria-current");
  const plain = await link.evaluate((element) => getComputedStyle(element).backgroundColor);

  await link.click();

  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(link).not.toHaveCSS("background-color", plain);
});

test.describe("on a touch phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const box = async (locator: Locator) => (await locator.boundingBox())!;
  const middle = async (locator: Locator) => {
    const { y, height } = await box(locator);
    return y + height / 2;
  };

  test("centres the heading on its button, and puts Restore on a line of its own", async ({ page, seed }) => {
    await seed.model("Shop");
    await seed.trash((await seed.model("Old")).id);
    await page.goto("/");
    const heading = page.getByRole("heading", { level: 1 });
    const button = page.getByRole("button", { name: "New model" });
    await expect(button).toBeVisible();
    expect(Math.abs((await middle(heading)) - (await middle(button)))).toBeLessThan(1);

    await page.goto("/trash");
    const restore = await box(page.getByRole("button", { name: "Restore Old" }));
    const facts = await box(rows(page).locator("time"));
    expect(restore.y).toBeGreaterThan(facts.y + facts.height);
  });
});
