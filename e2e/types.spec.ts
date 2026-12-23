// A type is the model's own word for a thing: the app has none of its own.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const addNode = (id: string, name: string, type: string, y: number): Operation => ({
  op: "addNode",
  node: { id, parentId: null, type, name, description: "", properties: {}, x: 0, y, width: 184, height: 64 },
});

const node = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const typeField = (page: Page) => page.getByRole("complementary").getByRole("combobox", { name: "Type" });
const options = (page: Page) => page.getByRole("option");

test("a new node has no type, and its card shows only its name", async ({ page, seed }) => {
  const { id } = await seed.model("Home");
  await page.goto(`/models/${id}`);

  await page.getByRole("button", { name: "Add node" }).click();
  await page.keyboard.press("Enter");

  await expect(node(page, "New node")).toHaveText("New node");
  await expect.poll(async () => (await seed.read(id)).nodes.map(({ type }) => type)).toEqual([""]);
  // Nothing in the model has a type, so there is nothing to suggest.
  await node(page, "New node").click();
  await typeField(page).click();
  await expect(typeField(page)).toBeFocused();
  await expect(options(page)).toHaveCount(0);
  // Nor is there a button to open a list with, until a type exists.
  const opener = typeField(page).locator("..").locator("button");
  await expect(opener).toBeHidden();
  await typeField(page).fill("appliance");
  await page.keyboard.press("Enter");
  await expect(opener).toBeVisible();
});

test("the node types suggested are those of the same model's nodes", async ({ page, seed }) => {
  const other = await seed.model("Elsewhere");
  await seed.change(other.id, [addNode(randomUUID(), "Boat", "vessel", 0)]);
  const { id } = await seed.model("Home");
  const [router, printer] = [randomUUID(), randomUUID()];
  await seed.change(id, [
    addNode(router, "Router", "gateway", 0),
    addNode(printer, "Printer", "", 160),
    { op: "addEdge", edge: { id: randomUUID(), sourceId: printer, targetId: router, type: "cable", name: "", properties: {} } },
  ]);
  // The other model is read first, so that the app has had its types in hand.
  await page.goto(`/models/${other.id}`);
  await expect(node(page, "Boat, vessel")).toBeVisible();
  await page.goto(`/models/${id}`);

  await node(page, "Printer").click();
  await typeField(page).click();

  await expect(options(page)).toHaveText(["gateway"]);
});

test("a long type gives way to the name of the node in the list to connect to", async ({ page, seed }) => {
  const { id } = await seed.model("Home");
  const name = "Cupboard under the stairs";
  await seed.change(id, [
    addNode(randomUUID(), "Printer", "", 0),
    addNode(randomUUID(), name, "a type with as many words in it as any type may have", 160),
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/models/${id}`);
  await node(page, "Printer").click();
  await page.keyboard.press("c");

  const shown = page.getByRole("option").getByText(name);
  await expect(shown).toBeVisible();
  expect(await shown.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
});
