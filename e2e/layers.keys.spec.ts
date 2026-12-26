// What keys do around a change of layer, and around what cannot be acted on.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, ID, openRack } from "./rack.ts";

const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });
const nodesOf = async (page: Page, model: string) =>
  ((await (await page.request.get(`/api/models/${model}`)).json()) as { nodes: { id: string; name: string; parentId: string | null; x: number }[] }).nodes;
const look = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

// Nothing is waited for between the keys: this is someone who knows what they want.
for (const gap of [0, 10, 30, 50]) {
  test.describe(`keys ${gap} ms apart, right after going up`, () => {
    const press = async (page: Page, ...keys: string[]) => {
      for (const key of keys) {
        await page.keyboard.press(key);
        await page.waitForTimeout(gap);
      }
    };

    test("N and a name make a node of that name", async ({ page, seed }) => {
      const model = await openRack(page, seed, ID.server);
      await expect(card(page, "Web app")).toBeVisible();

      await press(page, "u", "n", "C", "a", "b", "l", "e", "Enter");

      await expect.poll(async () => (await nodesOf(page, model)).find(({ name }) => name === "Cable")?.parentId).toBe(ID.rack);
      await expect(page.getByRole("dialog", { name: /Connect to/ })).toHaveCount(0);
      expect(await nodesOf(page, model)).toHaveLength(9);
    });

    test("Enter and a name rename the node come up from", async ({ page, seed }) => {
      const model = await openRack(page, seed, ID.server);
      await expect(card(page, "Web app")).toBeVisible();

      await press(page, "u", "Enter", "C", "a", "b", "l", "e", "Enter");

      await expect.poll(async () => (await nodesOf(page, model)).find(({ id }) => id === ID.server)?.name).toBe("Cable");
      await expect(page.getByRole("dialog", { name: /Connect to/ })).toHaveCount(0);
    });

    test("Delete asks, and the question keeps the keyboard", async ({ page, seed }) => {
      await openRack(page, seed, ID.server);
      await expect(card(page, "Web app")).toBeVisible();

      await press(page, "u", "Delete");

      const question = page.getByRole("dialog", { name: "Delete Server?" });
      await expect(question).toBeVisible();
      await page.waitForTimeout(200);
      await expect(question.getByRole("button", { name: "Delete" })).toBeFocused();
    });
  });
}

test("U pressed again at once goes up again", async ({ page, seed }) => {
  await openRack(page, seed, ID.server);
  await expect(card(page, "Web app")).toBeVisible();

  await page.keyboard.press("u");
  await page.keyboard.press("u");

  await expect(heading(page)).toHaveText("Home");
});

test("a move by held arrow is kept though the browser's back button leaves the layer", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await card(page, "Rack, 2 inside").dblclick();
  await card(page, "Switch").click();

  await page.keyboard.down("ArrowRight");
  await page.goBack();
  await page.keyboard.up("ArrowRight");

  await expect(heading(page)).toHaveText("Home");
  await expect.poll(async () => (await nodesOf(page, model)).find(({ id }) => id === ID.switch)?.x).toBe(8);
});

// What opens a picker, from what. A stand-in's node survives the layer, so it is only the layer that goes.
const PICKERS = [
  { dialog: "Connect to…", from: "a card", on: "Web app", key: "c" },
  { dialog: "Connect to…", from: "a stand-in", on: "Laptop, outside Server", key: "c" },
  { dialog: "Move into…", from: "a card", on: "Web app", key: "m" },
];

for (const { dialog, from, on, key } of PICKERS) {
  test(`typing on in ${dialog} from ${from} after the layer is deleted elsewhere does nothing`, async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    // A stand-in cannot be selected: the keyboard is all it takes.
    if (from === "a card") await card(page, on).click();
    else await card(page, on).focus();
    await page.keyboard.press(key);
    const field = page.getByRole("dialog", { name: dialog }).getByRole("combobox");
    await expect(field).toBeFocused();
    await page.keyboard.type("Dat");
    await expect(field).toHaveValue("Dat");

    await seed.change(model, [{ op: "removeNode", id: ID.server }]);
    const { revision } = await seed.read(model);
    await look(page);
    await expect(heading(page)).toHaveText("Rack");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Once the dialog has had time to give the keyboard back.
    await page.waitForTimeout(500);
    await page.keyboard.type("nco");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Delete");

    await page.waitForTimeout(500);
    await expect(nameField(page)).toHaveCount(0);
    await expect(card(page, "Switch")).toBeVisible();
    expect((await seed.read(model)).revision).toBe(revision);
  });
}

test("C picks, and the keyboard goes on to the name of what was made", async ({ page, seed }) => {
  await openRack(page, seed, ID.server);
  await card(page, "Web app").click();

  await page.keyboard.press("c");
  await page.getByRole("option", { name: "Backup" }).click();

  await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
});

test.describe("a stand-in with the keyboard", () => {
  test("a click on it lets the selection go", async ({ page, seed }) => {
    await openRack(page, seed, ID.rack);
    await card(page, "Switch").click();
    await expect(page.getByRole("complementary")).toBeVisible();

    await card(page, "Laptop, outside Rack").click();

    await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
    // What the panel shows now is what was clicked.
    await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Laptop");
  });

  test("Delete, the arrows and E do nothing while it has the focus", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.rack);
    await card(page, "Switch").click();
    await card(page, "Laptop, outside Rack").focus();

    for (const key of ["Delete", "Backspace", "ArrowRight", "e"]) await page.keyboard.press(key);

    await page.waitForTimeout(800);
    await expect(card(page, "Switch")).toBeVisible();
    await expect(card(page, "Laptop, outside Rack")).toBeFocused();
    expect((await seed.read(model)).revision).toBe(1);
  });
});

test("Select all then Delete works after a click on a stand-in", async ({ page, seed }) => {
  await openRack(page, seed, ID.rack);
  await card(page, "Laptop, outside Rack").click();

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");

  await expect(page.getByRole("dialog", { name: /^Delete/ })).toBeVisible();
});

test("Select all from a stand-in's menu leaves Delete working too", async ({ page, seed }) => {
  await openRack(page, seed, ID.rack);
  await card(page, "Laptop, outside Rack").focus();
  await page.locator(".react-flow__pane").click({ button: "right", position: { x: 20, y: 20 } });
  await page.getByRole("menuitem", { name: "Select all" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);

  await page.keyboard.press("Delete");

  await expect(page.getByRole("dialog", { name: /^Delete/ })).toBeVisible();
});
