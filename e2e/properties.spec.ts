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
  edge: { id, sourceId, targetId, type: "", name, color: null, pattern: null, properties: {} },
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
  // The first fit comes after the nodes are first drawn.
  await expect.poll(() => transform(page)).not.toBe("transform: translate(0px, 0px) scale(1);");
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

/** Starts typing a node's name in its card. */
async function nameOnCanvas(page: Page, name: string): Promise<void> {
  await node(page, name).click();
  await page.keyboard.press("Enter");
  await expect(page.locator(".react-flow").getByRole("textbox", { name: "Name" })).toBeFocused();
}

async function addProperty(page: Page, name: string): Promise<void> {
  await panel(page).getByRole("button", { name: "Add property" }).click();
  await panel(page).getByRole("combobox", { name: "New property name" }).fill(name);
  await page.keyboard.press("Enter");
}

async function setKind(page: Page, name: string, from: string, to: string): Promise<void> {
  await panel(page).getByRole("button", { name: `Kind of ${name}: ${from}` }).click();
  await page.getByRole("menuitemradio", { name: to }).click();
  // It fades out, and until it has, the next one opened is one of two.
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
}

/** Agrees to leave, and says what was asked. */
const leaving = (page: Page) =>
  new Promise<string>((resolve) => {
    page.once("dialog", (dialog) => {
      resolve(dialog.type());
      void dialog.accept();
    });
  });

const nodeCount = async (seed: Seeding, model: string) => (await seed.read(model)).nodes.length;
/** Has the page look for what others have changed, as it does on return to the tab. */
const look = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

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

test("closing the tab at once warns, and keeps what was typed", async ({ page, seed, context }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  await field(page, "Description").pressSequentially("Serves the shop.");
  const asked = leaving(page);

  await page.close({ runBeforeUnload: true });

  expect(await asked).toBe("beforeunload");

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

test("a double click still opens a node that the panel would cover", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 900, 0)]);

  await node(page, "API").dblclick();

  await expect(page).toHaveURL(new RegExp(`/${API}$`));
});

test("a node dragged straight after a click stays under the pointer, where the panel will be", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 900, 0)]);
  const start = await box(node(page, "API"));
  const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  const to = { x: from.x - 40, y: from.y + 120 };
  const offPointer = async () => {
    const { x, y, width, height } = await box(node(page, "API"));
    return Math.hypot(x + width / 2 - to.x, y + height / 2 - to.y);
  };

  await page.mouse.click(from.x, from.y);
  // Sooner than the panel opens after a click it would cover.
  await page.waitForTimeout(150);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  // Held for well past the time the panel would have opened.
  await page.waitForTimeout(800);

  // A drag starts only once the pointer has gone a little way, so the node trails it by that much.
  expect(await offPointer()).toBeLessThan(32);
  await expect(panel(page)).toHaveCount(0);

  await page.mouse.up();

  await expect(panel(page)).toBeVisible();
});

test("a connection is read whole, and choosing an end brings it into view", async ({ page, seed }) => {
  const long = "publishes every accepted order to the ledger and waits for the receipt before answering the customer";
  await open(page, seed, [
    addNode(WEB, "Web", 0, 0),
    addNode(API, "API", 3000, 0),
    addEdge(CALLS, WEB, API, long),
  ]);
  await node(page, "Web").click();

  await panel(page).getByRole("button", { name: `To API, at the top: ${long}`, exact: true }).click();

  await expect(field(page, "Name")).toHaveValue("API");
  await expect(node(page, "API")).toBeFocused();
  await expect(node(page, "API")).toBeInViewport({ ratio: 1 });

  await page.getByRole("group", { name: `Connection from Web to API: ${long}` }).press("Enter");
  await expect(panel(page)).toHaveAccessibleName("Web to API");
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
  const id = await open(page, seed, [...SHOP, { op: "updateNode", id: LEDGER, set: { type: "queue" } }]);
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

test("letters typed in the panel are not commands, while undo still is", async ({ page, seed }) => {
  const id = await open(page, seed, [addNode(API, "API", 0, 0, { public: { kind: "boolean", value: false } })]);
  await node(page, "API").click();
  const yes = panel(page).getByRole("button", { name: "Yes", exact: true });
  await yes.click();
  await saved(page);

  await expect(yes).toBeFocused();
  for (const key of ["n", "c", "e"]) await page.keyboard.press(key);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");

  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties.public).toEqual({
    kind: "boolean",
    value: false,
  });
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties.public).toEqual({
    kind: "boolean",
    value: true,
  });
});

for (const where of ["the panel", "the node"] as const) {
  test(`typing on after the thing is deleted elsewhere, in ${where}, does nothing`, async ({ page, seed }) => {
    const id = await open(page, seed);
    if (where === "the panel") {
      await node(page, "API").click();
      await field(page, "Description").click();
    } else await nameOnCanvas(page, "API");
    await page.keyboard.type("Some ");

    await seed.change(id, [{ op: "removeNode", id: API }]);
    await look(page);
    await expect(page.locator(".react-flow__node")).toHaveCount(2);
    await expect(page.getByText(/was not saved/)).toBeVisible();
    await page.keyboard.type("connection details");
    await page.keyboard.press("Delete");

    await expect(page.locator(".react-flow__node")).toHaveCount(2);
    await expect(page.getByRole("dialog", { name: /Connect to/ })).toHaveCount(0);
    expect(await nodeCount(seed, id)).toBe(2);
    // Until the person points at something else.
    await node(page, "Web").click();
    await page.keyboard.press("n");
    await expect(page.locator(".react-flow__node")).toHaveCount(3);
  });
}

test("closing the tab while naming a node on the canvas keeps the name", async ({ page, seed }) => {
  const id = await open(page, seed);
  await nameOnCanvas(page, "API");
  await page.keyboard.type("Gateway");
  const asked = leaving(page);

  await page.close({ runBeforeUnload: true });

  expect(await asked).toBe("beforeunload");
  await expect.poll(async () => (await nodeNamed(seed, id, API)).name).toBe("Gateway");
});

test("closing the tab while naming a new property keeps it", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  await panel(page).getByRole("button", { name: "Add property" }).click();
  await page.keyboard.type("owner");
  const asked = leaving(page);

  await page.close({ runBeforeUnload: true });

  expect(await asked).toBe("beforeunload");
  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties).toHaveProperty("owner");
});

test("a click is not lost to an error that leaving the field brings up", async ({ page, seed }) => {
  await open(page, seed, [addNode(API, "API", 0, 0, { replicas: { kind: "number", value: 2 } })]);
  await node(page, "API").click();
  await field(page, "replicas").fill("lots");

  await panel(page).getByRole("button", { name: "Add property" }).click();

  await expect(panel(page).getByRole("combobox", { name: "New property name" })).toBeFocused();
  await expect(panel(page).getByRole("alert")).toContainText("not a number");
});

test("a new name left for a click elsewhere takes neither the focus nor the click", async ({ page, seed }) => {
  const id = await open(page, seed, [addNode(API, "API", 0, 0, { z: { kind: "text", value: "" } })]);
  await node(page, "API").click();
  await panel(page).getByRole("button", { name: "Add property" }).click();
  await page.keyboard.type("owner");

  await field(page, "z").click();
  await page.keyboard.type("hello");
  await page.keyboard.press("Enter");

  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties).toEqual({
    owner: { kind: "text", value: "" },
    z: { kind: "text", value: "hello" },
  });
});

test("E goes into the panel straight after a click on a node the panel will cover", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1200, height: 700 });
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 900, 0)]);

  await node(page, "API").click();
  await page.keyboard.press("e");

  await expect(field(page, "Name")).toBeFocused();
});

test("the panel's parts line up and are of one height", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, seed, [
    addNode(API, "API", 0, 0, {
      count: { kind: "number", value: 1 },
      owner: { kind: "text", value: "a" },
    }),
  ]);
  await node(page, "API").click();
  const inside = (locator: Locator) =>
    locator.evaluate((element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return { left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), height: box.height };
    });
  const icon = (button: Locator) => box(button.locator("svg").last());

  const name = await inside(field(page, "Name"));
  // The box drawn round a combobox is its parent's.
  const type = await inside(panel(page).getByRole("combobox", { name: "Type" }).locator("xpath=.."));
  const description = await inside(field(page, "Description"));
  expect([name.height, type.height, description.height]).toEqual([36, 36, 36]);

  const number = await inside(field(page, "count"));
  const text = await inside(field(page, "owner"));
  expect([number.left, number.height]).toEqual([text.left, text.height]);
  const edge = (await box(field(page, "Name"))).x;
  // A name's letters start where the boxes do.
  expect((await inside(field(page, "Name of property owner"))).left).toBe(edge);
  expect((await icon(panel(page).getByRole("button", { name: "Add property" }))).x).toBeCloseTo(edge, 0);
  const close = await icon(panel(page).getByRole("button", { name: "Close" }));
  const remove = await icon(panel(page).getByRole("button", { name: "Remove owner" }));
  expect(remove.x + remove.width / 2).toBeCloseTo(close.x + close.width / 2, 0);

  const heading = await box(panel(page).getByRole("heading", { name: "Properties" }));
  const above = heading.y - (await box(field(page, "Description"))).y - description.height;
  const below = (await box(field(page, "Name of property count"))).y - heading.y - heading.height;
  expect(above).toBeGreaterThanOrEqual(20);
  expect(below).toBeLessThanOrEqual(6);
});

test("a long description is scrolled by the panel, not inside it", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "API").click();
  const description = field(page, "Description");

  await description.fill(Array.from({ length: 80 }, (_, line) => `Line ${line}`).join("\n"));

  expect(await description.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  expect((await box(description)).height).toBeGreaterThan(80 * 20);
});

/** A press as a hand makes one, with time between going down and coming up. */
async function press(page: Page, target: Locator): Promise<void> {
  const { x, y, width, height } = await box(target);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
}

test("Add property, clicked with a name still in its field, adds that one and starts the next", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  const addButton = panel(page).getByRole("button", { name: "Add property" });
  const newName = panel(page).getByRole("combobox", { name: "New property name" });

  await press(page, addButton);
  await page.keyboard.type("one");
  await press(page, addButton);
  await expect(newName).toBeFocused();
  await expect(newName).toHaveValue("");
  await page.keyboard.type("two");
  await press(page, addButton);
  await expect(newName).toBeFocused();
  await page.keyboard.type("three");
  await page.keyboard.press("Enter");

  await expect.poll(async () => Object.keys((await nodeNamed(seed, id, API)).properties).sort()).toEqual([
    "one",
    "three",
    "two",
  ]);
});

test("properties are added one after another by keyboard", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  const addButton = panel(page).getByRole("button", { name: "Add property" });
  await addButton.focus();

  for (const name of ["one", "two", "three"]) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await expect(field(page, name)).toBeFocused();
    await page.keyboard.type(`value of ${name}`);
    for (let tabs = 0; tabs < 20 && !(await addButton.evaluate((it) => it === document.activeElement)); tabs++) {
      await page.keyboard.press("Tab");
    }
    await expect(addButton).toBeFocused();
  }

  await expect.poll(async () => (await nodeNamed(seed, id, API)).properties).toEqual({
    one: { kind: "text", value: "value of one" },
    two: { kind: "text", value: "value of two" },
    three: { kind: "text", value: "value of three" },
  });
});

for (const [width, height, hasTouch] of [
  [1440, 900, false],
  [390, 844, true],
] as const) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height }, hasTouch, isMobile: hasTouch });

    test("the open-link icon is under the remove icon, and section headings are spaced alike", async ({ page, seed }) => {
      await open(page, seed, [
        addNode(WEB, "Web", 0, 0),
        addNode(API, "API", 0, 200, { runbook: { kind: "link", value: "https://example.com/" } }),
        addEdge(CALLS, WEB, API, "calls"),
      ]);
      await node(page, "API").click();
      const middle = async (locator: Locator) => {
        const icon = await box(locator.locator("svg").last());
        return icon.x + icon.width / 2;
      };
      /** The room between a section's heading and what is above the section. */
      const above = (name: string) =>
        panel(page)
          .getByRole("heading", { name })
          .evaluate((heading) => {
            const section = heading.closest("section")!;
            return heading.getBoundingClientRect().top - section.previousElementSibling!.getBoundingClientRect().bottom;
          });

      expect(await middle(panel(page).getByRole("link", { name: "Open runbook" }))).toBeCloseTo(
        await middle(panel(page).getByRole("button", { name: "Remove runbook" })),
        0,
      );
      expect([await above("Properties"), await above("Connections")]).toEqual([24, 24]);
      await page.getByRole("group", { name: "Connection from Web to API: calls" }).focus();
      await page.keyboard.press("Enter");
      await expect(panel(page)).toHaveAccessibleName("Web to API");
      // The ends stand first, above the name, as far from it as one field is from the next.
      const below = await panel(page)
        .getByRole("heading", { name: "Ends" })
        .evaluate((heading) => {
          const section = heading.closest("section")!;
          return section.nextElementSibling!.getBoundingClientRect().top - section.getBoundingClientRect().bottom;
        });
      expect([below, await above("Properties")]).toEqual([16, 24]);
    });
  });
}

test("each new selection opens at the top of the panel", async ({ page, seed }) => {
  const long: Properties = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [`key ${i}`, { kind: "text", value: "" }]),
  );
  await open(page, seed, [addNode(WEB, "Web", 0, 0, long), addNode(API, "API", 320, 0, long)]);
  const body = panel(page).locator('[data-slot="side-panel-body"]');
  await node(page, "Web").click();
  await panel(page).getByRole("button", { name: "Add property" }).scrollIntoViewIfNeeded();
  expect(await body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  await node(page, "API").click();

  await expect(field(page, "Name")).toHaveValue("API");
  expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
});

for (const picked of ["queue", "external"]) {
  test(`Escape leaves the type field after ${picked} is entered, so that what is typed next is not a type`, async ({ page, seed }) => {
    const id = await open(page, seed);
    await node(page, "API").click();
    await page.keyboard.press("e");
    await expect(field(page, "Name")).toBeFocused();
    await page.keyboard.press("Tab");
    const type = panel(page).getByRole("combobox", { name: "Type" });
    await expect(type).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(picked);
    await page.keyboard.press("Enter");

    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await expect(page.getByRole("group", { name: `API, ${picked}` })).toBeFocused();
    await saved(page);
    expect((await nodeNamed(seed, id, API)).type).toBe(picked);
  });
}
