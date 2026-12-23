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
    { op: "addEdge", edge: { id: randomUUID(), sourceId: printer, targetId: router, type: "cable", name: "", color: null, pattern: null, properties: {} } },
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

for (const thing of ["node", "connection"] as const) {
  test.describe(`clearing the type of a ${thing} by keyboard`, () => {
    /** Opens the panel on a thing typed "old", with "other" also in use, and empties the field. */
    async function empty(page: Page, seed: Parameters<Parameters<typeof test>[2]>[0]["seed"]) {
      const { id } = await seed.model("Home");
      const [a, b, edge] = [randomUUID(), randomUUID(), randomUUID()];
      const connect = (id: string, sourceId: string, targetId: string, type: string): Operation => ({
        op: "addEdge",
        edge: { id, sourceId, targetId, type, name: "", color: null, pattern: null, properties: {} },
      });
      await seed.change(id, [
        addNode(a, "A", "old", 0),
        addNode(b, "B", "other", 160),
        connect(edge, a, b, "old"),
        connect(randomUUID(), b, a, "other"),
      ]);
      await page.goto(`/models/${id}`);
      if (thing === "node") await node(page, "A, old").click();
      else {
        await page.getByRole("group", { name: "Connection from A to B" }).focus();
        await page.keyboard.press("Space");
      }
      await typeField(page).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await expect(typeField(page)).toHaveValue("");
      return async () => {
        const model = await seed.read(id);
        return thing === "node" ? model.nodes.find((n) => n.id === a)!.type : model.edges.find((e) => e.id === edge)!.type;
      };
    }

    test("Enter saves no type", async ({ page, seed }) => {
      const stored = await empty(page, seed);
      await expect(options(page)).toHaveText(["old", "other"]);
      await expect(page.locator("[role=option][data-highlighted]")).toHaveCount(0);

      await page.keyboard.press("Enter");

      await expect.poll(stored).toBe("");
      await expect(typeField(page)).toHaveValue("");
    });

    test("the arrows and Enter still take the highlighted type", async ({ page, seed }) => {
      const stored = await empty(page, seed);

      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("option", { name: "other" })).toHaveAttribute("data-highlighted");
      await page.keyboard.press("Enter");

      await expect.poll(stored).toBe("other");
      await expect(typeField(page)).toHaveValue("other");
    });

    test("Escape closes the list, and then leaves the field, which saves no type", async ({ page, seed }) => {
      const stored = await empty(page, seed);

      await page.keyboard.press("Escape");

      await expect(options(page)).toHaveCount(0);
      await expect(typeField(page)).toBeFocused();
      await expect(typeField(page)).toHaveValue("");
      expect(await stored()).toBe("old");
      await page.keyboard.press("Escape");
      await expect(typeField(page)).not.toBeFocused();
      await expect.poll(stored).toBe("");
    });
  });
}

test("Enter saves a type and puts its list away, a new type or one in use", async ({ page, seed }) => {
  const { id } = await seed.model("Home");
  await seed.change(id, [addNode(randomUUID(), "Router", "", 0), addNode(randomUUID(), "Printer", "", 160)]);
  await page.goto(`/models/${id}`);
  const list = page.getByRole("listbox");

  for (const name of ["Router", "Printer"]) {
    await node(page, name).click();
    await typeField(page).click();
    await page.keyboard.type("appliance");
    await page.keyboard.press("Enter");

    await expect(node(page, `${name}, appliance`)).toBeVisible();
    await expect(typeField(page)).toHaveAttribute("aria-expanded", "false");
    await expect(list).toBeHidden();
    await expect(typeField(page)).toBeFocused();
  }
});

test("an Enter that saves nothing leaves the type list open", async ({ page, seed }) => {
  const { id } = await seed.model("Home");
  await seed.change(id, [addNode(randomUUID(), "Router", "gateway", 0), addNode(randomUUID(), "Printer", "", 160)]);
  await page.goto(`/models/${id}`);
  await node(page, "Printer").click();
  await typeField(page).click();
  await page.keyboard.type("gate");
  // With nothing in it highlighted, so that Enter is about what was typed.
  await expect(typeField(page)).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Shift+Enter");
  await expect(typeField(page)).toHaveAttribute("aria-expanded", "true");
  // The Enter that only accepts a composed character.
  await typeField(page).dispatchEvent("keydown", { key: "Enter", isComposing: true });

  await expect(typeField(page)).toHaveAttribute("aria-expanded", "true");
  expect((await seed.read(id)).nodes.map(({ type }) => type).sort()).toEqual(["", "gateway"]);
});
