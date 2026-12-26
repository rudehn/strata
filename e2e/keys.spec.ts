// That keys meant for a dialog or menu never act on the canvas, from the moment it is asked for until it is gone.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test, zoomToFit } from "./fixtures.ts";
import { seeded } from "./perf/seed.ts";
import { card, cards, connection, edge, ID, node, openRack, RACK } from "./rack.ts";
import type { Seeding } from "./rack.ts";

const searchDialog = (page: Page) => page.getByRole("dialog", { name: "Search" });
const combobox = (page: Page) => page.getByRole("combobox");
const selected = (page: Page) => page.locator(".react-flow__node.selected");
const revision = async (seed: Seeding, model: string) => (await seed.read(model)).revision;

test("Cmd+K pressed the instant after a right-click opens nothing over the menu", async ({ page, seed }) => {
  await openRack(page, seed);

  for (let run = 0; run < 5; run += 1) {
    await card(page, "Laptop").click({ button: "right" });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(searchDialog(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(searchDialog(page)).toHaveCount(0);
  }
});

for (const [keys, what] of [
  ["ControlOrMeta+k", "Cmd+K"],
  ["/", "a slash"],
] as const) {
  test(`letters typed with no wait after ${what} all go into the search field`, async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Laptop").click();

    for (let run = 0; run < 5; run += 1) {
      await page.keyboard.press(keys);
      await page.keyboard.type("nuc");
      await expect(combobox(page)).toHaveValue("nuc");
      await page.keyboard.press("Escape");
      await expect(searchDialog(page)).toHaveCount(0);
    }

    await expect(cards(page)).toHaveCount(4);
    expect(await revision(seed, model)).toBe(1);
  });
}

/**
 * Presses the keys that ask for a dialog, and a letter the moment after, before anything else can run. Both are sent
 * from inside the page: keys sent one by one from outside arrive whenever they do, which proves nothing.
 */
const typedAtOnce = (page: Page, key: string, ctrlKey: boolean) =>
  page.evaluate(
    async ({ key, ctrlKey }) => {
      const press = (init: KeyboardEventInit) =>
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      press({ key, ctrlKey });
      await Promise.resolve();
      await Promise.resolve();
      const taken = !press({ key: "n" });
      return { into: document.activeElement!.tagName, taken };
    },
    { key, ctrlKey },
  );

for (const size of [500, 10_000]) {
  test(`in a model of ${size} nodes, a letter right after M, C or Cmd+K is not a command`, async ({ page, seed }) => {
    test.setTimeout(120_000);
    const { id } = await seed.model("Large");
    // 500 at the top, which is what a layer is made for, and the rest inside them.
    const operations = seeded(size, 0).map((operation, index) =>
      operation.op === "addNode" && index >= 500
        ? { ...operation, node: { ...operation.node, parentId: `00000000-0000-4000-8000-${(index % 500).toString(16).padStart(12, "0")}` } }
        : operation,
    );
    await seed.change(id, operations);
    await page.goto(`/models/${id}`);
    await expect(cards(page)).toHaveCount(500, { timeout: 60_000 });
    await zoomToFit(page);
    await cards(page).first().click();
    await expect(selected(page)).toHaveCount(1);

    for (const [key, ctrlKey] of [["m", false], ["c", false], ["k", true]] as const) {
      expect(await typedAtOnce(page, key, ctrlKey), key).toEqual({ into: "INPUT", taken: false });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(cards(page)).toHaveCount(500);
    }
    expect(await revision(seed, id)).toBe(1);
  });
}

test("a dialog that is fading out does not swallow keys", async ({ page, seed }) => {
  await openRack(page, seed);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(combobox(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");

  await expect(cards(page)).toHaveCount(5);
});

test("Escape that closes search leaves the selection as it was", async ({ page, seed }) => {
  await openRack(page, seed);
  await card(page, "Laptop").click();

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("Escape");

  await expect(searchDialog(page)).toHaveCount(0);
  await expect(card(page, "Laptop")).toHaveClass(/selected/);
  await expect(card(page, "Laptop")).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 700 } });

  test("the panel is no dialog: shortcuts work beside it", async ({ page, seed }) => {
    await openRack(page, seed);
    await zoomToFit(page);
    await card(page, "Laptop").click();
    await expect(page.getByRole("complementary")).toBeVisible();

    await page.keyboard.press("n");

    await expect(cards(page)).toHaveCount(5);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(searchDialog(page)).toBeVisible();
  });
});

const goThere = (page: Page) => page.getByRole("button", { name: "Go there" });
const gone = (page: Page) => page.getByText("It is no longer there.");
const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("Go there after a move says so when what moved has been deleted", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await card(page, "Router").click();
  await page.keyboard.press("m");
  await page.getByRole("option", { name: /^Rack/ }).click();
  await expect(goThere(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await seed.change(model, [{ op: "removeNode", id: ID.router }]);
  await refresh(page);
  await expect(card(page, "Rack, 2 inside")).toBeVisible();

  await goThere(page).click();

  await expect(gone(page)).toBeVisible();
});

test("Go there after a connection says so when it has been deleted", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.rack);
  // From a stand-in to something else outside, which this layer does not draw.
  await card(page, "Router, outside Rack").focus();
  await page.keyboard.press("c");
  await page.getByRole("combobox").fill("backup");
  await page.keyboard.press("Enter");
  await expect(goThere(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  const made = (await seed.read(model)).edges.find((edge) => edge.sourceId === ID.router && edge.targetId === ID.backup)!;
  await seed.change(model, [{ op: "removeEdge", id: made.id }]);
  await refresh(page);
  await page.waitForTimeout(500);

  await goThere(page).click();

  await expect(gone(page)).toBeVisible();
});

const view = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");

/** Whether the card is wholly on the canvas. */
async function inView(page: Page, name: string): Promise<boolean> {
  const canvas = (await page.locator("[data-canvas]").boundingBox())!;
  const { x, y, width, height } = (await card(page, name).boundingBox())!;
  return x >= canvas.x && y >= canvas.y && x + width <= canvas.x + canvas.width && y + height <= canvas.y + canvas.height;
}

test("Tab to a card off the screen brings it into view", async ({ page, seed }) => {
  await openRack(page, seed);
  await card(page, "Rack, 2 inside").focus();
  await page.setViewportSize({ width: 700, height: 720 });
  expect(await inView(page, "Backup")).toBe(false);

  // By way of the button on the Rack's own card.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");

  await expect(card(page, "Backup")).toBeFocused();
  await expect.poll(() => inView(page, "Backup")).toBe(true);
});

test("a click, or the window coming back, moves nothing to show the card in focus", async ({ page, seed }) => {
  await openRack(page, seed);
  // So that the keyboard was the last thing used.
  await page.keyboard.press("Tab");
  const canvas = (await page.locator("[data-canvas]").boundingBox())!;
  const laptop = (await card(page, "Laptop").boundingBox())!;
  const pan = async (by: number) => {
    await page.mouse.move(canvas.x + 40, canvas.y + canvas.height - 40);
    await page.mouse.down();
    await page.mouse.move(canvas.x + 40 + by, canvas.y + canvas.height - 40, { steps: 5 });
    await page.mouse.up();
  };
  // Half of the Laptop off the left, where the panel does not open.
  await pan(canvas.x - laptop.x - laptop.width / 2);
  const before = await view(page);

  await card(page, "Laptop").click({ position: { x: laptop.width - 10, y: 10 } });
  await expect(page.getByRole("complementary")).toBeVisible();
  expect(await view(page)).toBe(before);

  // Focused by the keyboard, then out of view, and left for another window and come back to.
  await page.keyboard.press("Escape");
  await card(page, "Router").focus();
  await page.keyboard.press("Shift+Tab");
  const held = page.locator(".react-flow__node:focus");
  await expect(held).toHaveAccessibleName("Backup");
  // Made narrow, which leaves the view as it was and the card outside it.
  await page.setViewportSize({ width: 500, height: 720 });
  const away = await view(page);
  await held.evaluate((it) => {
    // What a browser does when its window loses the keyboard and gets it again.
    it.focus({ preventScroll: true });
    it.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    it.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  expect(await view(page)).toBe(away);
});

test("Tab to a connection out of view brings both its ends into view", async ({ page, seed }) => {
  const [router, shelf] = [randomUUID(), randomUUID()];
  await openRack(page, seed, undefined, [node(router, "Router", 0, 0), node(shelf, "Shelf", 320, 160), edge(router, shelf)]);
  const canvas = (await page.locator("[data-canvas]").boundingBox())!;
  // The empty canvas dragged until both ends are off the right.
  await page.mouse.move(canvas.x + 40, canvas.y + 40);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 40, canvas.y + 40, { steps: 5 });
  await page.mouse.up();
  expect(await inView(page, "Shelf")).toBe(false);

  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("Tab");

  await expect(connection(page, "Router to Shelf")).toBeFocused();
  await expect.poll(() => inView(page, "Router")).toBe(true);
  await expect.poll(() => inView(page, "Shelf")).toBe(true);
});

// A row that goes while it has the keyboard must not leave the next key to the canvas, where it is about the node.
test.describe("when a row of the panel goes while it has the keyboard", () => {
  const panel = (page: Page) => page.getByRole("complementary");
  const row = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });

  async function disconnect(page: Page, seed: Seeding, model: string, name: string) {
    const { edges } = await seed.read(model);
    await seed.change(model, [{ op: "removeEdge", id: edges.find((edge) => edge.name === name)!.id }]);
    await refresh(page);
  }

  /** Presses what moves and what deletes a node on the canvas, and expects neither to happen to this one. */
  async function expectKeptFromCanvas(page: Page, name: string) {
    const at = () => card(page, name).boundingBox();
    const before = await at();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Delete");
    await expect(page.getByRole("dialog", { name: /^Delete/ })).toHaveCount(0);
    expect(await at()).toEqual(before);
  }

  test("from inside, taken by another tab, the next row has the keyboard", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Rack, 2 inside").click();
    await row(page, "From Router, at the top, to Switch: uplink").focus();

    await disconnect(page, seed, model, "uplink");

    await expect(row(page, "From Router, at the top, to Switch: uplink")).toHaveCount(0);
    await expect(row(page, "From Laptop, at the top, to Web app, in Server: browses")).toBeFocused();
    await expectKeptFromCanvas(page, "Rack, 2 inside");
  });

  test("among the node's own, taken back by an undo, the row beside it has the keyboard", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    await page.keyboard.press("c");
    await page.getByRole("option", { name: "Backup" }).click();
    // What was made is what is selected: back to the Router, whose connections are to be listed.
    await card(page, "Router").click();
    await row(page, "To Backup, at the top").focus();

    await page.keyboard.press("ControlOrMeta+z");

    await expect(row(page, "To Backup, at the top")).toHaveCount(0);
    await expect(row(page, "To Switch, in Rack: uplink")).toBeFocused();
    await expectKeptFromCanvas(page, "Router");
  });

  test("the last there is, the panel keeps the keyboard", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click();
    await row(page, "To Switch, in Rack: uplink").focus();

    await disconnect(page, seed, model, "uplink");

    await expect(row(page, "To Switch, in Rack: uplink")).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "Close" })).toBeFocused();
    await expectKeptFromCanvas(page, "Router");
  });

  test("the button for the rest, gone with the need for it, the row above it has the keyboard", async ({ page, seed }) => {
    const many = Array.from({ length: 51 }, (_, i) => edge(ID.web, ID.backup, `stream ${i + 1}`));
    // Without the Rack's other connections, so that these are all it lists.
    const model = await openRack(page, seed, undefined, [...RACK.filter((each) => each.op !== "addEdge"), ...many]);
    await card(page, "Rack, 2 inside").click();
    await row(page, "Show all 51").focus();

    await disconnect(page, seed, model, "stream 1");

    await expect(row(page, "Show all 51")).toHaveCount(0);
    await expect(row(page, "From Web app, in Server, to Backup, at the top: stream 50")).toBeFocused();
    await expectKeptFromCanvas(page, "Rack, 2 inside");
  });
});
