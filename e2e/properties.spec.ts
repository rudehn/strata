import { randomUUID } from "node:crypto";
import type { Operation, Properties } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";

const WEB = randomUUID();
const API = randomUUID();
const LEDGER = randomUUID();
const CALLS = randomUUID();

const addNode = (id: string, name: string, x: number, y: number, properties: Properties = {}): Operation => ({
  op: "addNode",
  node: { id, parentId: null, type: "service", name, description: "", properties, x, y, width: 184, height: 64 },
});
const addEdge = (id: string, sourceId: string, targetId: string, name: string): Operation => ({
  op: "addEdge",
  edge: { id, sourceId, targetId, type: "", name, properties: {} },
});

const SHOP: Operation[] = [
  addNode(WEB, "Web", 0, 0),
  addNode(API, "API", 320, 0),
  addNode(LEDGER, "Ledger", 320, 240),
  addEdge(CALLS, WEB, API, "calls"),
  addEdge(randomUUID(), API, LEDGER, "writes"),
];

type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

async function open(page: Page, seed: Seeding, operations: Operation[] = SHOP): Promise<string> {
  const { id } = await seed.model("Shop");
  await seed.change(id, operations);
  await page.goto(`/models/${id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(operations.filter(({ op }) => op === "addNode").length);
  return id;
}

const node = (page: Page, name: string) => page.getByRole("group", { name: `${name}, service`, exact: true });
const panel = (page: Page) => page.getByRole("complementary");
const field = (page: Page, name: string) => panel(page).getByRole("textbox", { name, exact: true });
const status = (page: Page) => page.getByRole("main").getByRole("status");
const saved = (page: Page) => expect(status(page)).toHaveText("Saved");
const transform = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");

async function nodeNamed(seed: Seeding, model: string, id: string) {
  return (await seed.read(model)).nodes.find((item) => item.id === id)!;
}

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

async function reload(page: Page): Promise<void> {
  await saved(page);
  await page.reload();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}

async function addProperty(page: Page, name: string): Promise<void> {
  await panel(page).getByRole("button", { name: "Add property" }).click();
  await panel(page).getByRole("combobox", { name: "New property name" }).fill(name);
  await page.keyboard.press("Enter");
}

async function setKind(page: Page, name: string, from: string, to: string): Promise<void> {
  await panel(page).getByRole("button", { name: `Kind of ${name}: ${from}` }).click();
  await page.getByRole("menuitemradio", { name: to }).click();
}

test("properties of each kind are added, edited, renamed and removed", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();

  await addProperty(page, "owner");
  await expect(field(page, "owner")).toBeFocused();
  await page.keyboard.type("payments");
  await page.keyboard.press("Enter");
  for (const [name, kind, text] of [
    ["replicas", "number", "1 200"],
    ["since", "date", "2026-05-01"],
    ["runbook", "link", "https://example.com/run"],
  ] as const) {
    await addProperty(page, name);
    await setKind(page, name, "text", kind);
    await field(page, name).fill(text);
    await page.keyboard.press("Enter");
  }
  await addProperty(page, "public");
  await setKind(page, "public", "text", "yes/no");
  await panel(page).getByRole("group", { name: "public" }).getByRole("button", { name: "Yes" }).click();

  await reload(page);
  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties).toEqual({
    owner: { kind: "text", value: "payments" },
    replicas: { kind: "number", value: 1200 },
    since: { kind: "date", value: "2026-05-01" },
    runbook: { kind: "link", value: "https://example.com/run" },
    public: { kind: "boolean", value: true },
  });
  await node(page, "API").click();
  await expect(panel(page).getByRole("textbox", { name: /^Name of property/ })).toHaveCount(5);
  const link = panel(page).getByRole("link", { name: "Open runbook" });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");

  await field(page, "replicas").fill("3");
  await field(page, "Name of property owner").fill("team");
  await page.keyboard.press("Enter");
  await panel(page).getByRole("button", { name: "Remove since" }).click();
  await reload(page);
  const after = (await nodeNamed(seed, id, API)).properties;
  expect(after).toMatchObject({ team: { kind: "text", value: "payments" }, replicas: { kind: "number", value: 3 } });
  expect(Object.keys(after).sort()).toEqual(["public", "replicas", "runbook", "team"]);
});

test("what cannot be saved stays in its field with the reason", async ({ page, seed }) => {
  const id = await open(page, seed, [
    addNode(API, "API", 0, 0, {
      runbook: { kind: "link", value: "https://example.com/" },
      owner: { kind: "text", value: "a few" },
    }),
  ]);
  await node(page, "API").click();

  await field(page, "runbook").fill("javascript:alert(1)");
  await field(page, "Description").click();
  await expect(panel(page).getByRole("alert")).toContainText("http:");
  await expect(field(page, "runbook")).toHaveValue("javascript:alert(1)");

  await field(page, "Name of property owner").fill("runbook");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("alert").filter({ hasText: "already has a property" })).toBeVisible();
  await field(page, "Name of property owner").fill("owner");
  await page.keyboard.press("Enter");

  await setKind(page, "owner", "text", "number");
  await expect(panel(page).getByRole("alert").filter({ hasText: "not a number" })).toBeVisible();
  await expect(field(page, "owner")).toHaveValue("a few");
  expect((await nodeNamed(seed, id, API)).properties).toEqual({
    runbook: { kind: "link", value: "https://example.com/" },
    owner: { kind: "text", value: "a few" },
  });
  await field(page, "owner").fill("7");
  await page.keyboard.press("Enter");
  await saved(page);
  expect((await nodeNamed(seed, id, API)).properties.owner).toEqual({ kind: "number", value: 7 });
  await setKind(page, "owner", "number", "text");
  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties.owner).toEqual({ kind: "text", value: "7" });
});

test("typed text goes to the thing it was typed for", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();

  await field(page, "Name").fill("Gateway");
  await node(page, "Ledger").click();

  await expect(field(page, "Name")).toHaveValue("Ledger");
  await saved(page);
  expect((await nodeNamed(seed, id, API)).name).toBe("Gateway");
  expect((await nodeNamed(seed, id, LEDGER)).name).toBe("Ledger");
});

test("closing the tab at once keeps what was typed", async ({ page, seed, context }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  await field(page, "Description").pressSequentially("Serves the shop.");

  await page.close({ runBeforeUnload: true });

  await expect.poll(async () => (await nodeNamed(seed, id, API)).description).toBe("Serves the shop.");
  expect(context.pages()).toHaveLength(0);
});

test("keys typed in a field stay there, and one visit is one step to undo", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  const description = field(page, "Description");
  await description.click();

  await page.keyboard.type("nc");
  for (const key of ["Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Shift+1", "e"]) {
    await page.keyboard.press(key);
  }
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await description.fill("First");
  // Saved by the rest in typing, with the field still in focus.
  await expect.poll(async () => (await nodeNamed(seed, id, API)).description).toBe("First");
  await page.keyboard.press("End");
  await page.keyboard.type(" words");
  await expect.poll(async () => (await nodeNamed(seed, id, API)).description).toBe("First words");

  // In the field, undo is the field's own: it takes typing back, and what is left is saved.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(description).not.toHaveValue("First words");
  const left = await description.inputValue();
  await expect.poll(async () => (await nodeNamed(seed, id, API)).description).toBe(left);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(description).toHaveValue("First words");

  await page.keyboard.press("Escape");
  await expect(node(page, "API")).toBeFocused();
  await saved(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(description).toHaveValue("");
  await expect.poll(async () => (await nodeNamed(seed, id, API)).description).toBe("");
});

test("the keyboard stays on the canvas, goes into the panel with E and comes back with Escape", async ({ page, seed }) => {
  await open(page, seed);

  await node(page, "API").click();
  await expect(panel(page)).toBeVisible();
  await expect(node(page, "API")).toBeFocused();
  await page.keyboard.press("e");
  await expect(field(page, "Name")).toBeFocused();
  await expect(field(page, "Name")).toHaveValue("API");
  await page.keyboard.press("Escape");
  await expect(node(page, "API")).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Details" }).hover();
  await expect(page.getByText("Edit details")).toBeVisible();
  await page.getByRole("button", { name: "Details" }).click();
  await expect(field(page, "Name")).toHaveValue("Shop");
  await expect(field(page, "Name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
});

test("opening the panel moves the view only to uncover what was picked", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  // Spread wide, so that fitting them leaves the last one where the panel will be.
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 900, 0)]);
  const before = await transform(page);

  await node(page, "Web").click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  expect(await transform(page)).toBe(before);

  const width = (await box(node(page, "API"))).width;
  await node(page, "API").click();
  await expect(panel(page)).toBeVisible();
  await expect
    .poll(async () => {
      const [picked, side] = [await box(node(page, "API")), await box(panel(page))];
      return side.x - (picked.x + picked.width);
    })
    .toBeCloseTo(16, 0);
  expect((await box(node(page, "API"))).width).toBeCloseTo(width, 0);
  const moved = await transform(page);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(panel(page)).toHaveCount(0);
  expect(await transform(page)).toBe(moved);
});

test("a double click still renames a node that the panel would cover", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 900, 0)]);

  await node(page, "API").dblclick();

  await expect(page.locator(".react-flow").getByRole("textbox", { name: "Name" })).toBeFocused();
});

test("a connection is read whole, and choosing an end brings it into view", async ({ page, seed }) => {
  const long = "publishes every accepted order to the ledger and waits for the receipt before answering the customer";
  await open(page, seed, [
    addNode(WEB, "Web", 0, 0),
    addNode(API, "API", 3000, 0),
    addEdge(CALLS, WEB, API, long),
  ]);
  await node(page, "Web").click();

  await panel(page).getByRole("button", { name: `To API: ${long}` }).click();

  await expect(field(page, "Name")).toHaveValue("API");
  await expect(node(page, "API")).toBeFocused();
  await expect(node(page, "API")).toBeInViewport({ ratio: 1 });

  await page.getByRole("group", { name: `Connection from Web to API: ${long}` }).press("Enter");
  await expect(panel(page)).toHaveAccessibleName("Connection");
  await expect(field(page, "Name")).toHaveValue(long);
  const name = await field(page, "Name").evaluate((element) => [element.scrollHeight, element.clientHeight]);
  expect(name[0]).toBeLessThanOrEqual(name[1]! + 1);
});

test("several things are counted and can be deleted", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "Web").click();
  await page.keyboard.press("ControlOrMeta+a");

  await expect(panel(page)).toContainText("3 nodes and 2 connections");
  await panel(page).getByRole("button", { name: "Delete" }).click();

  await expect(page.locator(".react-flow__node")).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the panel is accessible in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, seed, [
      addNode(WEB, "Web", 0, 0),
      addNode(API, "API", 320, 0, {
        owner: { kind: "text", value: "payments" },
        public: { kind: "boolean", value: true },
        runbook: { kind: "link", value: "https://example.com/" },
      }),
      addEdge(CALLS, WEB, API, "calls"),
    ]);
    await node(page, "API").click();
    await expect(panel(page)).toBeVisible();

    await expectAccessible(page);
  });
}

test("a type is picked from the list or typed, and Escape leaves the field as it is", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  const type = panel(page).getByRole("combobox", { name: "Type" });
  const typeOf = async () => (await nodeNamed(seed, id, API)).type;

  await type.click();
  await page.getByRole("option", { name: "queue" }).click();
  await expect.poll(typeOf).toBe("queue");
  await expect(type).toHaveValue("queue");

  await type.fill("cache");
  await page.keyboard.press("Enter");
  await expect.poll(typeOf).toBe("cache");

  await type.fill("");
  await page.keyboard.press("Tab");
  await expect.poll(typeOf).toBe("");

  await type.fill("system");
  await page.keyboard.press("Escape");
  // The first closed the list, if there was one.
  if (await type.evaluate((element) => element === document.activeElement)) await page.keyboard.press("Escape");
  await expect(page.locator(`.react-flow__node[data-id="${API}"]`)).toBeFocused();
  await expect.poll(typeOf).toBe("system");
});
