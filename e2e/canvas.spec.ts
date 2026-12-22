import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";

const WEB = randomUUID();
const API = randomUUID();
const LEDGER = randomUUID();

const addNode = (id: string, name: string, x: number | null, y: number | null): Operation => ({
  op: "addNode",
  node: { id, parentId: null, type: "service", name, description: "", properties: {}, x, y, width: 184, height: 64 },
});
const addEdge = (sourceId: string, targetId: string, name = ""): Operation => ({
  op: "addEdge",
  edge: { id: randomUUID(), sourceId, targetId, type: "", name, properties: {} },
});

/** Web calls API, which writes to Ledger. */
const SHOP: Operation[] = [
  addNode(WEB, "Web", 0, 0),
  addNode(API, "API", 320, 0),
  addNode(LEDGER, "Ledger", 320, 240),
  addEdge(WEB, API, "calls"),
  addEdge(API, LEDGER, "writes"),
];

type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

async function open(page: Page, seed: Seeding, operations: Operation[] = SHOP): Promise<string> {
  const { id } = await seed.model("Shop");
  if (operations.length > 0) await seed.change(id, operations);
  await page.goto(`/models/${id}`);
  await expect(page.getByRole("button", { name: "Add node" })).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(operations.filter(({ op }) => op === "addNode").length);
  return id;
}

const node = (page: Page, name: string) => page.getByRole("group", { name: `${name}, service`, exact: true });
const connection = (page: Page, ends: string) => page.getByRole("group", { name: `Connection from ${ends}` });
const nameField = (page: Page) => page.getByRole("textbox", { name: "Name" });
const status = (page: Page) => page.getByRole("main").getByRole("status");
/** The dialog that asks before a deletion. A toast is a dialog too. */
const question = (page: Page) => page.getByRole("dialog", { name: /^Delete .*\?$/ });
const selected = (page: Page) => page.locator(".react-flow__node.selected");

async function reload(page: Page): Promise<void> {
  await expect(status(page)).toHaveText("Saved");
  await page.reload();
  await expect(page.getByRole("button", { name: "Add node" })).toBeVisible();
}

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

async function middle(locator: Locator) {
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2 };
}

/** A point of the canvas with nothing on it, below and left of everything. */
async function blank(page: Page) {
  const { x, y, height } = await box(page.locator(".react-flow"));
  return { x: x + 60, y: y + height - 60 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

async function at(seed: Seeding, model: string, id: string) {
  const found = (await seed.read(model)).nodes.find((item) => item.id === id);
  return { x: found?.x, y: found?.y };
}

test.describe("adding and naming", () => {
  test("a double-click on empty canvas adds a node there, ready to name", async ({ page, seed }) => {
    const id = await open(page, seed, []);
    await expect(page.getByText(/to add the first node/)).toBeVisible();

    const point = await blank(page);
    await page.mouse.dblclick(point.x, point.y);
    await expect(nameField(page)).toBeFocused();
    await expect(nameField(page)).toHaveValue("New node");
    await nameField(page).fill("Gateway");
    await nameField(page).press("Enter");
    await expect(node(page, "Gateway")).toBeFocused();

    await reload(page);
    await expect(node(page, "Gateway")).toBeVisible();
    const [added] = (await seed.read(id)).nodes;
    expect([added!.x! % 8, added!.y! % 8].map(Math.abs)).toEqual([0, 0]);
  });

  test("the Add button and N add one in the middle of the view", async ({ page, seed }) => {
    const id = await open(page, seed, []);

    await page.getByRole("button", { name: "Add node" }).click();
    await nameField(page).fill("First");
    await nameField(page).press("Enter");
    await page.keyboard.press("n");
    await nameField(page).fill("Second");
    // Leaving the field keeps the name too.
    await page.getByRole("heading", { name: "Shop" }).click();

    await reload(page);
    await expect(node(page, "First")).toBeVisible();
    await expect(node(page, "Second")).toBeVisible();
    const [one, two] = (await seed.read(id)).nodes.sort((a, b) => a.x! - b.x!);
    expect([two!.x! - one!.x!, two!.y! - one!.y!]).toEqual([24, 24]);
  });

  test("a double-click or Enter renames, and Escape leaves the name as it was", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "API").getByText("API").dblclick();
    await nameField(page).fill("Gateway");
    await nameField(page).press("Enter");
    await expect(node(page, "Gateway")).toBeVisible();

    await node(page, "Web").click();
    await page.keyboard.press("Enter");
    await nameField(page).fill("Storefront");
    await nameField(page).press("Enter");

    await page.keyboard.press("Enter");
    await nameField(page).fill("Something else");
    await nameField(page).press("Escape");
    await expect(node(page, "Storefront")).toBeFocused();

    await reload(page);
    await expect(node(page, "Gateway")).toBeVisible();
    await expect(node(page, "Storefront")).toBeVisible();
  });

  test("shortcuts do nothing while a name is being typed", async ({ page, seed }) => {
    await open(page, seed);
    await node(page, "API").click();
    await page.keyboard.press("Enter");

    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("nc");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Shift+1");

    await expect(page.locator(".react-flow__node")).toHaveCount(3);
    await expect(selected(page)).toHaveCount(1);
    await expect(page.getByRole("dialog")).toBeHidden();
    // What is left of typing "nc", taking one letter back, deleting the other and pressing Shift+1.
    await expect(nameField(page)).toHaveValue("1");
  });
});

test.describe("connecting", () => {
  test("a drag from a node's edge to another node connects them", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "Ledger").hover();
    const handle = node(page, "Ledger").locator('[data-handleid="left"]');
    await expect(handle).toHaveCSS("opacity", "1");
    // Dropped on the body of the node, not on one of its dots.
    await drag(page, await middle(handle), await middle(node(page, "Web")));

    await expect(connection(page, "Ledger to Web")).toBeVisible();
    await reload(page);
    await expect(connection(page, "Ledger to Web")).toBeVisible();
  });

  test("letting go on empty canvas, or on the dot it started from, connects nothing", async ({ page, seed }) => {
    const id = await open(page, seed);
    const handle = node(page, "Web").locator('[data-handleid="bottom"]');
    await node(page, "Web").hover();
    const from = await middle(handle);

    await drag(page, from, await blank(page));
    await node(page, "Web").hover();
    await drag(page, from, from);

    await expect(page.locator(".react-flow__edge")).toHaveCount(2);
    expect((await seed.read(id)).revision).toBe(1);
  });

  test("C picks the other end from a list", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "Ledger").click();
    await page.keyboard.press("c");
    const dialog = page.getByRole("dialog", { name: "Connect to…" });
    await expect(dialog.getByRole("combobox")).toBeFocused();
    await page.keyboard.type("we");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");

    await expect(dialog).toBeHidden();
    await expect(node(page, "Ledger")).toBeFocused();
    await reload(page);
    await expect(connection(page, "Ledger to Web")).toBeVisible();
  });

  test("a node can be connected to itself", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "API").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Connect to…" }).click();
    await page.getByRole("combobox").fill("API");
    await page.getByRole("option", { name: /API/ }).click();

    await reload(page);
    const loop = connection(page, "API to API").locator(".react-flow__edge-path");
    // The loop stands clear above its node.
    expect((await box(loop)).y).toBeLessThan((await box(node(page, "API"))).y - 20);
  });
});

test.describe("moving", () => {
  test("a drag is one change, sent when it ends and snapped to 8 px", async ({ page, seed }) => {
    const id = await open(page, seed);
    const from = await middle(node(page, "Web"));

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 61, from.y + 103, { steps: 8 });
    expect((await seed.read(id)).revision).toBe(1);
    await page.mouse.up();

    await reload(page);
    const moved = await at(seed, id, WEB);
    expect([moved.x! % 8, moved.y! % 8].map(Math.abs)).toEqual([0, 0]);
    expect(moved.y).toBeGreaterThan(48);
    expect((await seed.read(id)).revision).toBe(2);
  });

  test("arrow keys move by 8 px, or 32 with Shift, and a held key is one change", async ({ page, seed }) => {
    const id = await open(page, seed);
    await node(page, "Web").click();

    for (let repeat = 0; repeat < 5; repeat++) await page.keyboard.down("ArrowRight");
    expect((await seed.read(id)).revision).toBe(1);
    await page.keyboard.up("ArrowRight");
    await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
    expect(await at(seed, id, WEB)).toEqual({ x: 40, y: 0 });

    await page.keyboard.press("Shift+ArrowDown");
    await reload(page);
    expect(await at(seed, id, WEB)).toEqual({ x: 40, y: 32 });
  });

  test("a move is sent after a pause even if the key is still down", async ({ page, seed }) => {
    const id = await open(page, seed);
    await node(page, "Web").click();

    await page.keyboard.down("ArrowDown");

    await expect.poll(async () => (await at(seed, id, WEB)).y).toBe(8);
    await page.keyboard.up("ArrowDown");
    expect((await seed.read(id)).revision).toBe(2);
  });

  test("a refresh in the middle of a drag does not move the node from under the pointer", async ({ page, seed }) => {
    const id = await open(page, seed);
    const from = await middle(node(page, "Web"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 120, { steps: 8 });
    const held = await box(node(page, "Web"));

    await seed.change(id, [{ op: "updateNode", id: WEB, set: { name: "Storefront", x: 640 } }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(node(page, "Storefront")).toBeVisible();
    expect(await box(node(page, "Storefront"))).toEqual(held);

    await page.mouse.move(from.x, from.y + 160, { steps: 4 });
    await page.mouse.up();
    await reload(page);
    const dropped = await at(seed, id, WEB);
    expect(dropped.x).toBe(0);
    expect(dropped.y).toBeGreaterThan(48);
  });

  test("a node with no position is given a place without that counting as an edit", async ({ page, seed }) => {
    const loose = randomUUID();
    const id = await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(loose, "Loose", null, null)]);

    expect((await box(node(page, "Loose"))).y).toBeGreaterThan((await box(node(page, "Web"))).y);
    expect((await seed.read(id)).revision).toBe(1);

    await node(page, "Loose").click();
    await page.keyboard.press("ArrowRight");
    await reload(page);
    expect((await at(seed, id, loose)).x).toBe(8);
  });
});

test.describe("selecting several", () => {
  test("Shift-drag boxes them, and moving them is one change", async ({ page, seed }) => {
    const id = await open(page, seed);
    const web = await box(node(page, "Web"));
    const api = await box(node(page, "API"));

    await page.keyboard.down("Shift");
    await drag(page, { x: web.x - 20, y: web.y - 40 }, { x: api.x + api.width + 20, y: api.y + api.height + 20 });
    await page.keyboard.up("Shift");

    await expect(selected(page)).toHaveCount(2);
    // The connection between them, and not the one leading out of the box.
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);

    const from = await middle(node(page, "Web"));
    await drag(page, from, { x: from.x, y: from.y + 80 });
    await reload(page);
    const [a, b] = [await at(seed, id, WEB), await at(seed, id, API)];
    expect(a.y).toBeGreaterThan(0);
    expect(b.y).toBe(a.y);
    expect((await seed.read(id)).revision).toBe(2);
  });

  test("Shift-click adds to the selection and takes away from it", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "Web").click();
    await node(page, "Ledger").click({ modifiers: ["Shift"] });
    await expect(selected(page)).toHaveCount(2);
    await node(page, "Web").click({ modifiers: ["Shift"] });
    await expect(selected(page)).toHaveCount(1);
    await expect(node(page, "Ledger")).toHaveClass(/selected/);
  });

  test("Cmd or Ctrl+A takes everything, arrows move it, and deleting it asks nothing", async ({ page, seed }) => {
    const id = await open(page, seed);

    await page.keyboard.press("ControlOrMeta+a");
    await expect(selected(page)).toHaveCount(3);
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
    await page.keyboard.press("Backspace");

    await expect(page.locator(".react-flow__node")).toHaveCount(0);
    await expect(question(page)).toBeHidden();
    await expect(page.getByText("Deleted 3 nodes")).toBeVisible();
    await reload(page);
    await expect(page.locator(".react-flow__node")).toHaveCount(0);
  });

  test("the keyboard reaches and selects a node and a connection", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "Web").focus();
    await page.keyboard.press(" ");
    await expect(node(page, "Web")).toHaveClass(/selected/);
    await connection(page, "Web to API: calls").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
    await expect(selected(page)).toHaveCount(0);
    await page.keyboard.press("Delete");

    await reload(page);
    await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  });
});

test.describe("deleting and undoing", () => {
  test("asks before taking connections with a node, and says how many", async ({ page, seed }) => {
    await open(page, seed);
    await node(page, "API").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("dialog", { name: "Delete API?" });
    await expect(dialog).toContainText("2 connections go with it.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(node(page, "API")).toBeVisible();

    await node(page, "API").click();
    await page.keyboard.press("Delete");
    await dialog.getByRole("button", { name: "Delete" }).click();

    await reload(page);
    await expect(page.locator(".react-flow__node")).toHaveCount(2);
    await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  });

  test("a connection, or a node with none, goes at once from the menu or with Backspace", async ({ page, seed }) => {
    await open(page, seed, [...SHOP, addNode(randomUUID(), "Spare", 0, 240)]);

    await node(page, "Spare").click();
    await page.keyboard.press("Backspace");
    await expect(node(page, "Spare")).toBeHidden();

    // On the line itself, clear of its name.
    const { x, y, width, height } = await box(connection(page, "Web to API: calls").locator(".react-flow__edge-path"));
    await page.mouse.click(x + width * 0.15, y + height / 2, { button: "right" });
    await page.getByRole("menuitem", { name: "Delete" }).click();

    await expect(question(page)).toBeHidden();
    await reload(page);
    await expect(page.locator(".react-flow__node")).toHaveCount(3);
    await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  });

  test("Undo brings back a deleted node and its connections", async ({ page, seed }) => {
    await open(page, seed);
    await node(page, "API").click();
    await page.keyboard.press("Delete");
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();

    await page.getByText("Deleted API").locator("..").locator("..").locator("..").getByRole("button", { name: "Undo" }).click();

    await reload(page);
    await expect(node(page, "API")).toBeVisible();
    await expect(connection(page, "Web to API: calls")).toBeVisible();
    await expect(connection(page, "API to Ledger: writes")).toBeVisible();
  });

  test("the toast's Undo takes nothing else back once there are later edits", async ({ page, seed }) => {
    await open(page, seed);
    await node(page, "API").click();
    await page.keyboard.press("Delete");
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await node(page, "Web").click();
    await page.keyboard.press("ArrowDown");

    await page.getByRole("button", { name: "Undo", exact: true }).last().click();

    await expect(page.getByText("Not brought back: the model has changed since")).toBeVisible();
    await expect(node(page, "API")).toBeHidden();
  });

  test("the toolbar and Cmd or Ctrl+Z undo, and redo with Shift", async ({ page, seed }) => {
    const id = await open(page, seed);
    const undo = page.getByRole("group", { name: "Editing" });
    await node(page, "Web").click();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await at(seed, id, WEB)).x).toBe(8);

    await undo.getByRole("button", { name: "Undo" }).click();
    await reload(page);
    expect((await at(seed, id, WEB)).x).toBe(0);

    // The history outlives a page left inside the app, not a reload, so make another change.
    await node(page, "Web").click();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await seed.read(id)).revision).toBe(5);
    expect((await at(seed, id, WEB)).x).toBe(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await reload(page);
    expect((await at(seed, id, WEB)).x).toBe(8);

    await node(page, "Web").click();
    await page.keyboard.press("ArrowRight");
    await undo.getByRole("button", { name: "Undo" }).click();
    await undo.getByRole("button", { name: "Redo" }).click();
    await reload(page);
    expect((await at(seed, id, WEB)).x).toBe(16);
  });

  test("says in plain words when newer changes are in the way of an undo", async ({ page, seed, problems }) => {
    // The server refuses the undo, which is how the newer change is found.
    problems.allow(/409/);
    const id = await open(page, seed);
    await node(page, "Web").click();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
    await seed.change(id, [{ op: "updateNode", id: WEB, set: { x: 400 } }]);

    await page.keyboard.press("ControlOrMeta+z");

    await expect(page.getByText("Nothing was undone, because newer changes are in the way.").first()).toBeVisible();
    expect((await at(seed, id, WEB)).x).toBe(400);
  });
});

test("Zoom to fit, from the toolbar or with Shift+1, brings everything back into view", async ({ page, seed }) => {
  await open(page, seed);

  for (const fit of [
    () => page.getByRole("button", { name: "Zoom to fit" }).click(),
    () => page.keyboard.press("Shift+1"),
  ]) {
    const from = await blank(page);
    await drag(page, from, { x: from.x + 1200, y: from.y - 500 });
    await expect(node(page, "API")).not.toBeInViewport();
    await fit();
    await expect(node(page, "API")).toBeInViewport();
    await expect(node(page, "Web")).toBeInViewport();
  }
});

test("any name stays inside its node, as text", async ({ page, seed }) => {
  const names = ["A very long name ".repeat(12).slice(0, 200), "unbroken".repeat(25), "<b>x</b>"];
  await open(
    page,
    seed,
    names.map((name, index) => addNode(randomUUID(), name, index * 240, 0)),
  );

  for (const name of names) {
    const card = node(page, name.trim());
    const text = card.getByText(name.trim(), { exact: true });
    const [outer, inner] = [await box(card), await box(text)];
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(inner.y).toBeGreaterThanOrEqual(outer.y);
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
    expect(await card.locator("b").count()).toBe(0);
  }
});

test("an edit made offline stays on screen and is saved when the network returns", async ({ page, seed, context, problems }) => {
  problems.allow(/ERR_INTERNET_DISCONNECTED/);
  const id = await open(page, seed);
  await context.setOffline(true);

  await page.keyboard.press("n");
  await nameField(page).fill("Offline");
  await nameField(page).press("Enter");

  await expect(status(page)).toHaveText("Offline - changes will be saved when you reconnect");
  await expect(node(page, "Offline")).toBeVisible();
  await context.setOffline(false);
  await reload(page);
  await expect(node(page, "Offline")).toBeVisible();
  expect((await seed.read(id)).nodes).toHaveLength(4);
});

test("says when the model has been deleted elsewhere, and leads back", async ({ page, seed, problems }) => {
  problems.allow(/404/);
  const id = await open(page, seed);
  await seed.trash(id);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(page.getByRole("heading", { name: "There is no such model" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "All models" }).click();
  await expect(page.getByRole("heading", { name: "Models" })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`in the ${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the canvas, its menu and its dialogs pass an accessibility check", async ({ page, seed }) => {
      await open(page, seed);
      await node(page, "API").click();
      await expectAccessible(page);

      await node(page, "API").click({ button: "right" });
      await expect(page.getByRole("menu")).toBeVisible();
      // A menu is put at the end of the page, outside its landmarks, as popups are.
      await expectAccessible(page, ["region"]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toBeHidden();

      await page.keyboard.press("c");
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectAccessible(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();

      await page.keyboard.press("Delete");
      await expectAccessible(page);
    });
  });
}
