import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, connection, ID, node, openRack, RACK } from "./rack.ts";

const LONG = "a shelf in the far corner of the cellar, behind the boiler and the paint, under the stairs, labelled quince";

/** The rack, with things to find that are not names. */
const MODEL: Operation[] = [
  ...RACK,
  { op: "updateNode", id: ID.database, properties: { address: { kind: "text", value: "10.0.0.7" } } },
  { op: "updateNode", id: ID.router, set: { type: "gateway", description: LONG } },
  {
    op: "addEdge",
    edge: {
      id: randomUUID(),
      sourceId: ID.switch,
      targetId: ID.database,
      type: "copper",
      name: "patch",
      properties: { colour: { kind: "text", value: "Crème" } },
    },
  },
];

const dialog = (page: Page) => page.getByRole("dialog", { name: "Search" });
const field = (page: Page) => dialog(page).getByRole("combobox", { name: "Search the model" });
const results = (page: Page) => dialog(page).getByRole("option");
const found = (page: Page) => dialog(page).getByRole("status");

async function search(page: Page, text: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(text);
}

test("a node deep down is found by a property, and chosen by keyboard is selected and in view", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);

  await search(page, "0.7");

  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("Database");
  await expect(results(page)).toContainText("in Rack / Server");
  await expect(results(page)).toContainText("address: 10.0.0.7");
  await expect(results(page).locator("mark")).toHaveText("0.7");
  await expect(found(page)).toHaveText("1 found");
  await expectAccessible(page);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.server}$`));
  await expect(dialog(page)).toBeHidden();
  const database = card(page, "Database");
  await expect(database).toHaveClass(/selected/);
  await expect(database).toBeInViewport();
  await expect(database).toBeFocused();
});

test("a result further down the list is reached with the arrows", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, MODEL);

  // The names that start with it, in order: Rack, the connection "reads", Router.
  await search(page, "r");
  await expect(results(page).first()).toContainText("Rack");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/models\/[^/]+$/);
  await expect(card(page, "Router, gateway")).toHaveClass(/selected/);
});

test("a result in the layer on screen is selected and brought into view", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [...MODEL, node(randomUUID(), "Far away", 4000, 3000)]);
  await expect(card(page, "Laptop")).toBeInViewport();
  await page.mouse.move(300, 300);
  await page.mouse.wheel(3000, 2000);

  await search(page, "laptop");
  await page.keyboard.press("Enter");

  await expect(card(page, "Laptop")).toHaveClass(/selected/);
  await expect(card(page, "Laptop")).toBeInViewport();
});

test("a connection is found, and chosen is selected where it is drawn on its own", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await search(page, "creme");
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("patch");
  await expect(results(page)).toContainText("Switch (in Rack) to Database (in Rack / Server)");
  await expect(results(page)).toContainText("colour: Crème");
  await page.keyboard.press("Enter");

  await expect(connection(page, "Switch to Server: patch")).toHaveClass(/selected/);
  await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toHaveValue("patch");
});

test("no result says so", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await search(page, "walrus");

  await expect(results(page)).toHaveCount(0);
  await expect(found(page)).toHaveText("Nothing found");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
});

test("before anything is typed it says what is searched, and it starts empty each time", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await page.getByRole("button", { name: "Search" }).click();

  await expect(field(page)).toBeFocused();
  await expect(dialog(page)).toContainText("names, types, descriptions and properties");
  await expect(results(page)).toHaveCount(0);
  await expect(found(page)).toHaveText("");
  await expectAccessible(page);
  await page.keyboard.type("rack");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.keyboard.press("/");
  await expect(field(page)).toHaveValue("");
});

test("at most 50 are listed, with how many more there are", async ({ page, seed }) => {
  const disks = Array.from({ length: 62 }, (_, n) => node(randomUUID(), `Disk ${n}`, (n % 8) * 240, Math.floor(n / 8) * 120));
  await openRack(page, seed, undefined, disks);

  await search(page, "disk");

  await expect(results(page)).toHaveCount(50);
  await expect(found(page)).toHaveText("50 listed, 12 more. Type more to narrow them down.");
});

test("a match far along a long value or name is in view", async ({ page, seed }) => {
  const long = node(randomUUID(), `${"an exceedingly long name ".repeat(5)}damson`, 0, 480);
  await openRack(page, seed, undefined, [...MODEL, long]);

  for (const word of ["quince", "damson"]) {
    await search(page, word);
    await expect(results(page)).toHaveCount(1);
    const mark = (await results(page).locator("mark").boundingBox())!;
    const row = (await results(page).boundingBox())!;
    expect(mark.x).toBeGreaterThanOrEqual(row.x);
    expect(mark.x + mark.width).toBeLessThanOrEqual(row.x + row.width);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
  }
});

test("Escape puts the focus back where it was", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await card(page, "Router, gateway").click();
  await expect(card(page, "Router, gateway")).toBeFocused();

  await search(page, "rack");
  await page.keyboard.press("Escape");

  await expect(dialog(page)).toBeHidden();
  await expect(card(page, "Router, gateway")).toBeFocused();
});

test("a slash typed in a field is text, and Cmd+K there keeps what was typed", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await card(page, "Laptop").click();
  const description = page.getByRole("complementary").getByRole("textbox", { name: "Description" });
  await description.click();
  await page.keyboard.type("on/off");
  await expect(dialog(page)).toBeHidden();

  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");

  await expect(description).toBeFocused();
  await expect(description).toHaveValue("on/off");
  await expect
    .poll(async () => (await seed.read(model)).nodes.find((each) => each.id === ID.laptop)!.description)
    .toBe("on/off");
});

test("a slash opens it from the canvas and from the panel", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await page.keyboard.press("/");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();

  await card(page, "Laptop").click();
  await page.getByRole("complementary").getByRole("button", { name: "Open" }).focus();
  await page.keyboard.press("/");
  await expect(field(page)).toBeFocused();
});

test("a name being typed on the canvas is kept when search opens", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await card(page, "Laptop").click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Notebook");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");

  await expect(card(page, "Notebook")).toBeFocused();
  await expect.poll(async () => (await seed.read(model)).nodes.find((each) => each.id === ID.laptop)!.name).toBe("Notebook");
});
