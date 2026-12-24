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
  edge: { id: randomUUID(), sourceId, targetId, type: "", name, color: null, pattern: null, properties: {} },
});

/** A point on a connection's line, halfway along it. */
const middleOfLine = (connection: Locator) =>
  connection.locator(".react-flow__edge-path").evaluate((path: SVGPathElement) => {
    const { x, y } = path.getPointAtLength(path.getTotalLength() * 0.3).matrixTransform(path.getScreenCTM()!);
    return { x, y };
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
/** One added here, which has no type. */
const untyped = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const connection = (page: Page, ends: string) => page.getByRole("group", { name: `Connection from ${ends}` });
// The one in the node, not the panel's.
const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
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
    await expect(untyped(page, "Gateway")).toBeFocused();

    await reload(page);
    await expect(untyped(page, "Gateway")).toBeVisible();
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
    await expect(untyped(page, "First")).toBeVisible();
    await expect(untyped(page, "Second")).toBeVisible();
    const [one, two] = (await seed.read(id)).nodes.sort((a, b) => a.x! - b.x!);
    // Clear of one another, with room between.
    expect(Math.abs(two!.x! - one!.x!) >= 200 || Math.abs(two!.y! - one!.y!) >= 80).toBe(true);
  });

  test("a name stays where it is when renaming starts", async ({ page, seed }) => {
    await open(page, seed);
    /** Where the text begins on screen, past the element's own border and padding. */
    const textStart = (element: HTMLElement) => {
      const { x, width } = element.getBoundingClientRect();
      const { borderLeftWidth, paddingLeft } = getComputedStyle(element);
      return x + (parseFloat(borderLeftWidth) + parseFloat(paddingLeft)) * (width / element.offsetWidth);
    };
    const before = await node(page, "API").getByText("API").evaluate(textStart);

    await node(page, "API").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();

    await expect(nameField(page)).toBeFocused();
    expect(await nameField(page).evaluate(textStart)).toBeCloseTo(before, 0);
  });

  test("Rename in the menu or Enter renames, and Escape leaves the name as it was", async ({ page, seed }) => {
    await open(page, seed);

    await node(page, "API").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(nameField(page)).toBeFocused();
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

test("a drag begun the moment another was let go is kept", async ({ page, seed }) => {
  const id = await open(page, seed);
  const ledger = async () => (await seed.read(id)).nodes.find(({ name }) => name === "Ledger")!;
  const at = (await ledger()) as { x: number; y: number };
  const { x, y, width, height } = await box(node(page, "Ledger"));

  // Sent from inside the page, with the timers the first lift sets held back until the second drag has begun: the
  // order in which a quick hand can have them, with nothing left to chance.
  await node(page, "Ledger").evaluate(
    async (card, { x, y }) => {
      const send = (target: EventTarget, type: string, clientX: number, clientY: number) =>
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX, clientY }));
      const drawn = async () => {
        for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
      };
      /** A drag begins with its first move, and what moves is what comes after. */
      const begin = (atX: number, atY: number) => {
        send(card, "mousedown", atX, atY);
        send(window, "mousemove", atX + 8, atY);
      };

      begin(x, y);
      send(window, "mousemove", x + 104, y);
      await drawn();
      const set = window.setTimeout.bind(window);
      const clear = window.clearTimeout.bind(window);
      const held = new Map<number, () => void>();
      let last = 0;
      window.setTimeout = ((run: () => void) => {
        held.set(--last, run);
        return last;
      }) as typeof window.setTimeout;
      window.clearTimeout = (timer) => {
        if (!held.delete(timer as number)) clear(timer);
      };
      send(window, "mouseup", x + 104, y);
      window.setTimeout = set;
      await drawn();
      begin(x + 96, y);
      window.clearTimeout = clear;
      for (const run of held.values()) run();
      send(window, "mousemove", x + 104, y + 96);
      await drawn();
      send(window, "mouseup", x + 104, y + 96);
    },
    { x: x + width / 2, y: y + height / 2 },
  );

  // Both drags were saved, not only drawn.
  await expect(status(page)).toHaveText("Saved");
  expect(await ledger()).toMatchObject({ x: at.x + 96, y: at.y + 96 });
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

  test("once a drag has connected them, the dots go with the pointer and do not stay behind", async ({ page, seed }) => {
    await open(page, seed);
    const dots = node(page, "Ledger").locator('[data-handleid="left"]');
    await node(page, "Ledger").hover();
    await drag(page, await middle(dots), await middle(node(page, "Web")));
    await expect(connection(page, "Ledger to Web")).toBeVisible();

    await page.mouse.move(0, 0);

    await expect(dots).toHaveCSS("opacity", "0");
    // The keyboard still shows them where it is, once it has left the name of what was made.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await node(page, "Ledger").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(node(page, "Ledger")).toBeFocused();
    await expect(dots).toHaveCSS("opacity", "1");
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
    // What was made is selected, to be named.
    await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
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

  test("a selected card dragged with Cmd or Ctrl held takes the rest along", async ({ page, seed }) => {
    const id = await open(page, seed);
    await node(page, "Web").click();
    await node(page, "API").click({ modifiers: ["Shift"] });

    const from = await middle(node(page, "Web"));
    await page.keyboard.down("ControlOrMeta");
    await drag(page, from, { x: from.x, y: from.y + 80 });
    await page.keyboard.up("ControlOrMeta");

    await reload(page);
    const [a, b] = [await at(seed, id, WEB), await at(seed, id, API)];
    expect(a.y).toBeGreaterThan(0);
    expect(b.y).toBe(a.y);
    expect((await seed.read(id)).revision).toBe(2);
  });

  test("a card that is not selected is dragged alone", async ({ page, seed }) => {
    const id = await open(page, seed);
    await node(page, "Web").click();
    await node(page, "API").click({ modifiers: ["Shift"] });

    const from = await middle(node(page, "Ledger"));
    await drag(page, from, { x: from.x, y: from.y + 80 });

    await reload(page);
    expect((await at(seed, id, LEDGER)).y).toBeGreaterThan(240);
    expect([(await at(seed, id, WEB)).y, (await at(seed, id, API)).y]).toEqual([0, 0]);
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
    // A level line has no height, so Playwright does not call it visible.
    await expect(connection(page, "Web to API: calls")).toBeAttached();
    await expect(connection(page, "API to Ledger: writes")).toBeAttached();
  });

  for (const [what, change] of [
    ["another change", async (page: Page) => {
      await node(page, "Web").click();
      await page.keyboard.press("ArrowDown");
    }],
    ["an undo from the keyboard", (page: Page) => page.keyboard.press("ControlOrMeta+z")],
  ] as const) {
    test(`the delete toast goes after ${what}, when its Undo would no longer be true`, async ({ page, seed }) => {
      await open(page, seed);
      await node(page, "API").click();
      await page.keyboard.press("Delete");
      await question(page).getByRole("button", { name: "Delete" }).click();
      await expect(page.getByText("Deleted API")).toBeVisible();
      await expect(page.locator(".react-flow__node:focus")).toHaveCount(1);

      await change(page);

      await expect(page.getByText("Deleted API")).toBeHidden();
    });
  }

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
  await expect(untyped(page, "Offline")).toBeVisible();
  await context.setOffline(false);
  await reload(page);
  await expect(untyped(page, "Offline")).toBeVisible();
  expect((await seed.read(id)).nodes).toHaveLength(4);
});

test("says when the model has been deleted elsewhere, and leads back", async ({ page, seed, problems }) => {
  problems.allow(/404/);
  const id = await open(page, seed);
  await seed.trash(id);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(page.getByRole("heading", { name: "This model is in the trash" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Open the trash" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "All models" }).click();
  await expect(page.getByRole("heading", { name: "Models", exact: true })).toBeVisible();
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

test("a name being typed stays when its node is zoomed out of view, and no key runs as a shortcut", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "Web").click();
  await page.keyboard.press("Enter");
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.type("Pay");

  // Zooming in on the far corner takes the node off the screen.
  const { x, y, width, height } = await box(page.locator(".react-flow"));
  await page.mouse.move(x + width - 5, y + height - 40);
  for (let turn = 0; turn < 6; turn++) await page.mouse.wheel(0, -300);
  await expect(page.locator(`.react-flow__node[data-id="${WEB}"]`)).not.toBeInViewport();
  await page.keyboard.type("ments nc");
  await page.keyboard.press("Enter");

  await expect.poll(async () => (await seed.read(id)).nodes.find((item) => item.id === WEB)?.name).toBe("Payments nc");
  expect((await seed.read(id)).nodes).toHaveLength(3);
});

test("a deletion asks again when more would go than it said", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  await page.keyboard.press("Delete");
  await expect(question(page)).toContainText("2 connections go with it.");
  await seed.change(id, [addEdge(LEDGER, API), addEdge(API, WEB)]);

  await question(page).getByRole("button", { name: "Delete" }).click();

  await expect(question(page)).toContainText("4 connections go with it.");
  expect((await seed.read(id)).nodes).toHaveLength(3);
  await question(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await seed.read(id)).edges).toHaveLength(0);
});

test("a new node lands in free space, and on the pointer with a double-click", async ({ page, seed }) => {
  const id = await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 200, 0), addNode(LEDGER, "Ledger", 400, 0)]);

  for (const add of [() => page.keyboard.press("n"), () => page.getByRole("button", { name: "Add node" }).click()]) {
    await add();
    await nameField(page).press("Enter");
  }

  await expect.poll(async () => (await seed.read(id)).nodes).toHaveLength(5);
  const { nodes } = await seed.read(id);
  for (const one of nodes) {
    for (const other of nodes) {
      if (one.id >= other.id) continue;
      const apart =
        Math.abs(one.x! - other.x!) >= 184 + 16 || Math.abs(one.y! - other.y!) >= 64 + 16;
      // The three set up closer together than the margin stay as they were.
      if (one.name === "New node" || other.name === "New node") expect(apart).toBe(true);
    }
  }
  const canvas = await box(page.locator(".react-flow"));
  const on = { x: canvas.x + 160, y: canvas.y + canvas.height - 120 };
  await page.mouse.dblclick(on.x, on.y);
  await nameField(page).press("Enter");
  await expect.poll(async () => (await seed.read(id)).nodes).toHaveLength(6);
  const placed = await box(page.locator(".react-flow__node.selected"));
  expect(Math.abs(placed.x + placed.width / 2 - on.x)).toBeLessThan(10);
  expect(Math.abs(placed.y + placed.height / 2 - on.y)).toBeLessThan(10);
});

test("the focus stays somewhere useful around a deletion", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "API").click();
  await page.keyboard.press("Delete");
  await question(page).getByRole("button", { name: "Cancel" }).click();
  await expect(node(page, "API")).toBeFocused();

  await page.keyboard.press("Delete");
  await question(page).getByRole("button", { name: "Delete" }).click();
  // A neighbour of what went.
  await expect(page.locator(".react-flow__node:focus")).toHaveAttribute("aria-label", /^(Web|Ledger),/);

  await page.getByRole("button", { name: "Undo", exact: true }).last().click();
  await expect(node(page, "API")).toBeFocused();

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect(page.locator("[data-canvas]")).toBeFocused();
});

test("a dialog that is still fading out does not take the focus back", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "API").click();
  await page.keyboard.press("Delete");
  await question(page).getByRole("button", { name: "Delete" }).click();
  // The person has moved on before the fade has ended.
  const neighbour = page.locator(".react-flow__node:focus");
  await expect(neighbour).toBeVisible();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect(page.locator("[data-canvas]")).toBeFocused();

  await expect(page.locator('[data-slot="dialog-backdrop"]')).toHaveCount(0);
  await expect(page.locator("[data-canvas]")).toBeFocused();
});

test("undo waits for a drag to end, and Escape cancels the drag", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "Web").click();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  const from = await middle(node(page, "Web"));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 80, { steps: 5 });
  await page.keyboard.press("ControlOrMeta+z");
  await page.mouse.move(from.x, from.y + 120, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await seed.read(id)).revision).toBe(3);
  await expect(status(page)).toHaveText("Saved");
  expect((await at(seed, id, WEB)).x).toBe(8);
  expect((await at(seed, id, WEB)).y).toBeGreaterThan(48);

  const dropped = await box(node(page, "Web"));
  const again = await middle(node(page, "Web"));
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + 80, again.y, { steps: 5 });
  await page.keyboard.press("Escape");
  expect(await box(node(page, "Web"))).toEqual(dropped);
  await page.mouse.move(again.x + 120, again.y, { steps: 3 });
  expect(await box(node(page, "Web"))).toEqual(dropped);
  await page.mouse.up();
  expect((await seed.read(id)).revision).toBe(3);
});

test("a connection being drawn runs as it will, to the card it would end on", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "Ledger").hover();
  const from = await middle(node(page, "Ledger").locator('[data-handleid="left"]'));
  const to = await box(node(page, "Web"));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x + 20, to.y + to.height - 10, { steps: 8 });

  await expect(page.locator(`.react-flow__node[data-id="${WEB}"] .strata-target`)).toBeVisible();
  // A straight line between the borders, not a curve from the dot.
  await expect(page.locator(".react-flow__connectionline path")).toHaveAttribute("d", /^M [\d.,-]+ L [\d.,-]+$/);
  await page.mouse.up();
  await expect(page.locator(".strata-target")).toHaveCount(0);
});

test("the connection picker's list is below its field and covers neither title nor description", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "Web").click();
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "Connect to…" });
  const field = await box(dialog.getByRole("combobox"));
  const list = await box(page.getByRole("listbox"));
  const popup = await box(dialog);

  expect(list.y).toBeGreaterThanOrEqual(field.y + field.height);
  expect(list.y + list.height).toBeLessThanOrEqual(popup.y + popup.height);
  // The field spans the dialog, inside its padding.
  expect(field.width).toBeGreaterThan(popup.width - 60);
  await expect(dialog.getByText("A connection from Web.")).toBeInViewport();
});

test("focus shows on a node, selected or not", async ({ page, seed }) => {
  await open(page, seed);
  const web = node(page, "Web");
  const card = web.locator(".strata-card");
  const look = async () => ({
    outline: await web.evaluate((element) => getComputedStyle(element).outlineStyle),
    shadow: await card.evaluate((element) => getComputedStyle(element).boxShadow),
  });

  await web.focus();
  await expect(web).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(web).toHaveClass(/selected/);
  const focused = await look();
  await web.blur();
  const resting = await look();

  expect(focused.outline).toBe("solid");
  expect(resting.outline).toBe("none");
  // One ring: the card's soft one gives way to the solid one around it.
  expect(focused.shadow).not.toBe(resting.shadow);
});

test("Saved is level with the model's name", async ({ page, seed }) => {
  await open(page, seed);
  const title = await middle(page.getByRole("heading", { name: "Shop" }));
  const saved = await middle(status(page));

  expect(Math.abs(title.y - saved.y)).toBeLessThanOrEqual(0.5);
});

test("Delete and Backspace work on the canvas, not from the toolbar", async ({ page, seed }) => {
  await open(page, seed);
  await node(page, "API").click();
  await page.getByRole("button", { name: "Zoom to fit" }).focus();

  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");

  await expect(question(page)).toBeHidden();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
});

test("Tab goes through the nodes in reading order, and a moved node keeps the focus", async ({ page, seed }) => {
  // Ids that sort against the reading order.
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  await open(page, seed, [addNode(id(1), "Third", 0, 200), addNode(id(2), "Second", 320, 0), addNode(id(3), "First", 0, 0)]);

  await node(page, "First").focus();
  await page.keyboard.press("Tab");
  await expect(node(page, "Second")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(node(page, "Third")).toBeFocused();

  await node(page, "First").click();
  for (let step = 0; step < 8; step++) await page.keyboard.press("Shift+ArrowDown");
  await expect(status(page)).toHaveText("Saved");
  await expect(node(page, "First")).toBeFocused();
  await node(page, "Third").focus();
  await page.keyboard.press("Tab");
  await expect(node(page, "First")).toBeFocused();
});

test("edge names keep clear of the cards and of one another, and give the whole name on hover", async ({ page, seed }) => {
  const long = "browses the whole catalogue of things on sale";
  await open(page, seed, [
    ...SHOP,
    addEdge(API, API, "retries"),
    addEdge(API, API, "expires stale carts"),
    addEdge(LEDGER, WEB, long),
    addEdge(API, WEB, "answers"),
  ]);
  const names = page.locator(".strata-edge-name");
  await expect(names).toHaveCount(6);

  const boxes = await Promise.all((await names.all()).map(box));
  const cards = await Promise.all((await page.locator(".react-flow__node").all()).map(box));
  const overlaps = (a: (typeof boxes)[0], b: (typeof boxes)[0]) =>
    a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
  for (const [index, one] of boxes.entries()) {
    expect(boxes.slice(index + 1).filter((other) => overlaps(one, other))).toEqual([]);
    expect(cards.filter((card) => overlaps(one, card))).toEqual([]);
  }

  const cut = names.filter({ hasText: "browses" });
  await cut.hover();
  await expect(cut).toHaveClass(/whole/);
  await expect.poll(() => whole(cut)).toBe(true);

  await names.filter({ hasText: "answers" }).click();
  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
});

test("an edge's name goes with a node being dragged", async ({ page, seed }) => {
  await open(page, seed);
  const name = page.locator(".strata-edge-name", { hasText: "calls" });
  const before = await middle(name);
  const from = await middle(node(page, "Web"));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 160, { steps: 5 });
  // Half as far as the node at one end, as the middle of the line does.
  await expect.poll(async () => (await middle(name)).y - before.y).toBeGreaterThan(40);
  await page.mouse.up();
});

/** Starts dragging Web and leaves the button down, with the node 80px lower on screen. */
async function holdDragged(page: Page) {
  const resting = await box(node(page, "Web"));
  const from = await middle(node(page, "Web"));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 80, { steps: 5 });
  await expect.poll(async () => (await box(node(page, "Web"))).y - resting.y).toBeGreaterThan(40);
  return { resting, from };
}

test("a drag cut off by the window losing focus goes back, and the editor carries on", async ({ page, seed }) => {
  const id = await open(page, seed);
  const { resting, from } = await holdDragged(page);

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));

  await expect.poll(() => box(node(page, "Web"))).toEqual(resting);
  await page.mouse.move(from.x, from.y + 120, { steps: 3 });
  await page.mouse.up();
  expect(await box(node(page, "Web"))).toEqual(resting);
  expect((await seed.read(id)).revision).toBe(1);
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await seed.read(id)).revision).toBe(3);
});

test("a dragged node deleted by someone else leaves the editor working", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  const { from } = await holdDragged(page);

  await seed.change(id, [{ op: "removeNode", id: WEB }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(node(page, "Web")).toHaveCount(0);
  await page.mouse.move(from.x, from.y + 120, { steps: 3 });
  await page.mouse.up();

  await node(page, "Ledger").click();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await seed.read(id)).revision).toBe(4);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await seed.read(id)).revision).toBe(5);
  await page.keyboard.press("Delete");
  await question(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await seed.read(id)).nodes).toHaveLength(1);
});

test("a deletion being checked shows that it is busy", async ({ page, seed }) => {
  const id = await open(page, seed);
  await node(page, "API").click();
  await page.keyboard.press("Delete");
  await expect(question(page)).toBeVisible();
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/api/models/${id}`, async (route) => {
    await held;
    await route.continue();
  });
  const confirm = question(page).getByRole("button", { name: "Delete" });

  await confirm.click();

  await expect(confirm).toHaveAttribute("aria-busy", "true");
  await expect(confirm.locator(".animate-spin")).toBeVisible();
  answer();
  await expect(question(page)).toBeHidden();
  await expect.poll(async () => (await seed.read(id)).nodes).toHaveLength(2);
});

/** The line of an edge as points on the screen. */
const sampled = (path: Locator) =>
  path.evaluate((element) => {
    const line = element as SVGPathElement;
    const matrix = line.getScreenCTM()!;
    const length = line.getTotalLength();
    return Array.from({ length: 101 }, (_, i) => {
      const { x, y } = line.getPointAtLength((length * i) / 100).matrixTransform(matrix);
      return { x, y };
    });
  });
type Area = { x: number; y: number; width: number; height: number };
const holds = (area: Area, { x, y }: { x: number; y: number }) =>
  x > area.x && x < area.x + area.width && y > area.y && y < area.y + area.height;

test("edge names leave arrowheads and loops in sight", async ({ page, seed }) => {
  await open(page, seed, [
    addNode(WEB, "Web", 0, 80),
    addNode(API, "API", 272, 0),
    addNode(LEDGER, "Ledger", 272, 176),
    // A shallow slope, and a steep line up past two loops.
    addEdge(WEB, API, "confirms payment"),
    addEdge(LEDGER, API, "looks up prices"),
    addEdge(LEDGER, LEDGER, "retries"),
    addEdge(LEDGER, LEDGER, "expires stale carts"),
  ]);
  const names = page.locator(".strata-edge-name");
  await expect(names).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  const lines = await Promise.all((await page.locator(".react-flow__edge-path").all()).map(sampled));

  for (const name of await names.all()) {
    const area = await box(name);
    for (const points of lines) {
      // The last few pixels of a line are its arrowhead.
      expect(holds(area, points.at(-1)!), await name.textContent() ?? "").toBe(false);
    }
  }
  const prices = await box(names.filter({ hasText: "looks up prices" }));
  for (const points of lines.filter((points) => points[0]!.x !== points.at(-1)!.x)) {
    const [start, end] = [points[0]!, points.at(-1)!];
    const isLoop = Math.abs(start.y - end.y) < 8 && Math.abs(start.x - end.x) < 90;
    if (isLoop) expect(points.filter((point) => holds(prices, point))).toEqual([]);
  }
});

const whole = (name: Locator) =>
  name.evaluate((element) =>
    [element, ...element.querySelectorAll("*")].every(
      // A row that is not a box of its own has no size to overflow.
      (part) => part.clientWidth === 0 || (part.scrollWidth <= part.clientWidth && part.scrollHeight <= part.clientHeight),
    ),
  );

test("a name a little too long for its line takes two lines", async ({ page, seed }) => {
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 272, 0), addEdge(WEB, API, "browses the shop")]);
  await page.evaluate(() => document.fonts.ready);
  const name = page.locator(".strata-edge-name");

  await expect.poll(() => whole(name)).toBe(true);
  const area = await box(name);
  for (const card of await page.locator(".react-flow__node").all()) {
    const other = await box(card);
    expect(area.x >= other.x + other.width - 1 || area.x + area.width <= other.x + 1).toBe(true);
  }
});

test("a name that is cut short shows whole when its connection is selected or in focus", async ({ page, seed }) => {
  const long = "browses the whole catalogue of things on sale, one page after another";
  await open(page, seed, [addNode(WEB, "Web", 0, 0), addNode(API, "API", 272, 0), addEdge(WEB, API, long)]);
  const name = page.locator(".strata-edge-name");
  const inSight = async () => {
    const at = await middle(name);
    return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".strata-edge-name")?.className, at);
  };
  await expect.poll(() => whole(name)).toBe(false);

  await connection(page, `Web to API: ${long}`).focus();
  await expect.poll(() => whole(name)).toBe(true);
  expect(await inSight()).toContain("strata-edge-name");

  await node(page, "Web").focus();
  await expect.poll(() => whole(name)).toBe(false);
  await name.click();
  await expect.poll(() => whole(name)).toBe(true);
});

// What is kept of one model must not be taken for another's, or for what it was before the other was looked at.
test("a connection says the new name of a card named just before another model was open", async ({ page, seed }) => {
  const other = await seed.model("Depot");
  await seed.change(other.id, [addNode(randomUUID(), "Crate", 0, 0)]);
  const shop = await seed.model("Shop");
  await seed.change(shop.id, SHOP);
  // From one model to the other by way of the list, so that the browser's history holds both.
  await page.goto(`/models/${other.id}`);
  await expect(node(page, "Crate")).toBeVisible();
  await page.getByRole("link", { name: /^Strata/ }).first().click();
  await page.getByRole("link", { name: "Shop", exact: true }).click();
  await expect(connection(page, "Web to API: calls")).toHaveCount(1);

  await node(page, "Web").click();
  const name = page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Storefront");
  // Back past the list, with the name still being typed.
  await page.evaluate(() => history.go(-2));
  await expect(node(page, "Crate")).toBeVisible();
  await page.evaluate(() => history.go(2));

  await expect(node(page, "Storefront")).toBeVisible();
  await expect(connection(page, "Storefront to API: calls")).toHaveCount(1);
});

test("a connection is named by double-clicking it, or with Enter once it is selected", async ({ page, seed }) => {
  const id = await open(page, seed);
  const connection = page.getByRole("group", { name: "Connection from Web to API: calls" });
  const name = page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true });

  const { x, y } = await middleOfLine(connection);
  await page.mouse.dblclick(x, y);

  await expect(name).toBeFocused();
  // The whole of the old name is taken, so that typing replaces it, and nothing else on the page is.
  await page.keyboard.type("asks");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await seed.read(id)).edges.map((edge) => edge.name).sort()).toEqual(["asks", "writes"]);
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe("");

  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Connection from Web to API: asks" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
});

test("with several selected, the cards do not all sprout connection dots", async ({ page, seed }) => {
  await open(page, seed);
  const dots = node(page, "Web").locator(".react-flow__handle").first();
  await node(page, "Web").click();
  await expect(dots).toHaveCSS("opacity", "1");

  await page.keyboard.press("ControlOrMeta+a");
  await page.mouse.move(0, 0);
  await expect(node(page, "API").locator(".react-flow__handle").first()).toHaveCSS("opacity", "0");
  await node(page, "Web").hover();
  await expect(dots).toHaveCSS("opacity", "1");
});

test("a connection with the keyboard's focus is coloured to the tip of its arrow", async ({ page, seed }) => {
  await open(page, seed);
  const connection = page.getByRole("group", { name: "Connection from Web to API: calls" });
  const line = connection.locator(".react-flow__edge-path");
  await expect(line).toHaveAttribute("marker-end", "url(#strata-arrow-gray)");

  await node(page, "Web").focus();
  await page.keyboard.press("Tab");
  while (!(await connection.evaluate((element) => element.matches(":focus-visible")))) await page.keyboard.press("Tab");

  await expect(line).toHaveAttribute("marker-end", "url(#strata-arrow-selected)");
});

test("calls a connection a connection to a screen reader", async ({ page, seed }) => {
  await open(page, seed);
  const calls = connection(page, "Web to API: calls");

  await expect(calls).toHaveAttribute("aria-roledescription", "connection");
  await expect(calls).toHaveAccessibleDescription(
    "Press enter or space to select a connection. You can then press delete to remove it or escape to cancel.",
  );
});
