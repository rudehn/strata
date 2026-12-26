// Common things where a person sees them: on a card, in the panel, in menus and on the toolbar.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { atRest, expect, expectAccessible, test } from "./fixtures.ts";
import { card, connection, edge, ID, node, openRack, RACK } from "./rack.ts";

const panel = (page: Page) => page.getByRole("complementary");
const inside = (page: Page, name: string) => card(page, name).getByRole("button", { name: /inside/ });
const cards = (page: Page) => page.locator(".react-flow__node");
const nameField = (page: Page) => panel(page).getByRole("textbox", { name: "Name", exact: true });

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

async function middle(locator: Locator) {
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2 };
}

test.describe("\"inside\" on a card", () => {
  test("is a button that opens the node, at a click", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    await inside(page, "Rack, 2 inside").click();

    await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
    await expect(card(page, "Server, 2 inside")).toBeVisible();
  });

  test("opens once at a double click, which adds and opens nothing in what it leads to", async ({ page, seed }) => {
    // What is inside lies where the button was, so that the second click lands on a card with a button of its own.
    const model = await openRack(page, seed);
    const at = await middle(inside(page, "Rack, 2 inside"));

    await page.mouse.dblclick(at.x, at.y);

    await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
    await expect(card(page, "Server, 2 inside")).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
    expect((await seed.read(model)).revision).toBe(1);
  });

  test("moves the card when a drag starts on it", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    const from = await middle(inside(page, "Rack, 2 inside"));
    const before = await box(card(page, "Rack, 2 inside"));

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 100, { steps: 5 });
    await page.mouse.up();

    await expect.poll(async () => (await seed.read(model)).revision).toBe(2);
    await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
    expect((await box(card(page, "Rack, 2 inside"))).y).toBeGreaterThan(before.y + 50);
  });

  test("is reached by Tab after its card, and pressed with Enter or Space", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    for (const key of ["Enter", "Space"]) {
      await card(page, "Rack, 2 inside").focus();
      await page.keyboard.press("Tab");
      await expect(inside(page, "Rack, 2 inside")).toBeFocused();
      // The first time round, when there is nothing but the canvas to look at: a card with a button in it, focused.
      if (key === "Enter") await expectAccessible(page);

      await page.keyboard.press(key);

      await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.rack}$`));
      await page.keyboard.press("u");
      await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
    }
  });

  test("is not in the way of a click on a card too far out to be read", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await page.locator(".react-flow__pane").hover({ position: { x: 20, y: 200 } });
    for (let turns = 0; turns < 12; turns++) await page.mouse.wheel(0, 400);
    await expect.poll(async () => (await box(card(page, "Rack, 2 inside"))).width).toBeLessThan(40);
    // Where the button was, which is no longer there to be found by what it says.
    const { x, y } = await middle(card(page, "Rack, 2 inside").locator("[data-open-inside]"));

    await page.mouse.click(x, y);

    await expect(card(page, "Rack, 2 inside")).toHaveClass(/selected/);
    await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
  });

  test("is at least 24 px to hit, both ways, where a layer too large to be read opens", async ({ page, seed }) => {
    const [west, mid, east] = [randomUUID(), randomUUID(), randomUUID()];
    await openRack(page, seed, undefined, [
      node(west, "West", -3000, 0),
      node(mid, "Middle", 0, 0),
      node(east, "East", 3000, 0),
      node(randomUUID(), "Held", 0, 0, mid),
    ]);
    const { x, y } = await middle(inside(page, "Middle, 1 inside"));
    await expect(page.locator(".react-flow__viewport")).toHaveAttribute("style", /scale\(0\.75\)/);

    for (const [dx, dy] of [[0, -11.5], [0, 11.5], [-11.5, 0], [11.5, 0]]) {
      const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.textContent, [x + dx!, y + dy!]);
      expect(hit, `${dx}, ${dy}`).toBe("1 inside");
    }
  });

  test("is at least 24 px to hit", async ({ page, seed }) => {
    await openRack(page, seed);
    const button = inside(page, "Rack, 2 inside");
    const { x, y } = await middle(button);
    expect((await box(button)).width).toBeGreaterThanOrEqual(24);

    for (const [dx, dy] of [[0, -11.5], [0, 11.5]]) {
      const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.textContent, [x + dx!, y + dy!]);
      expect(hit).toBe("2 inside");
    }
  });
});

test.describe("in the panel", () => {
  test("one node has Connect to and Delete", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click();

    await panel(page).getByRole("button", { name: "Connect to…" }).click();
    await expect(page.getByRole("dialog", { name: "Connect to…" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await panel(page).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog", { name: "Delete Router?" }).getByRole("button", { name: "Delete" }).click();

    await expect(card(page, "Router")).toHaveCount(0);
    await expect.poll(async () => (await seed.read(model)).nodes).toHaveLength(7);
  });

  const feeds: Operation = {
    op: "addEdge",
    edge: {
      id: randomUUID(),
      sourceId: ID.router,
      targetId: ID.backup,
      type: "power",
      name: "feeds",
      color: "red",
      pattern: "dotted",
      properties: { amps: { kind: "number", value: 2 } },
    },
  };

  test("one connection has its ends swapped, which one undo takes back", async ({ page, seed }) => {
    const model = await openRack(page, seed, undefined, [...RACK, feeds]);
    const edgeOf = async () => (await seed.read(model)).edges.find((each) => each.name === "feeds")!;
    const before = await edgeOf();
    await connection(page, "Router to Backup: feeds").press("Enter");

    await panel(page).getByRole("button", { name: "Swap ends" }).click();

    await expect(connection(page, "Backup to Router: feeds")).toBeVisible();
    await expect(panel(page).getByRole("button", { name: /^From: / })).toHaveAccessibleName("From: Backup");
    await expect(panel(page).getByRole("button", { name: "Swap ends" })).toBeFocused();
    await expect.poll(edgeOf).toEqual({ ...before, sourceId: ID.backup, targetId: ID.router });
    expect((await seed.read(model)).revision).toBe(2);
    await expectAccessible(page);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(connection(page, "Router to Backup: feeds")).toBeVisible();
    await expect.poll(edgeOf).toEqual(before);
  });

  test("a connection of a node to itself is offered no swap", async ({ page, seed }) => {
    await openRack(page, seed, undefined, [...RACK, edge(ID.router, ID.router, "loop")]);
    await connection(page, "Router to Router: loop").press("Enter");

    await expect(panel(page).getByRole("button", { name: "Delete" })).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "Swap ends" })).toHaveCount(0);
  });

  test("Delete and Swap ends are about the connection shown, whatever has joined its line", async ({ page, seed }) => {
    const model = await openRack(page, seed, undefined, [...RACK, feeds]);
    await connection(page, "Router to Backup: feeds").press("Enter");
    await seed.change(model, [edge(ID.router, ID.backup, "second")]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator('.react-flow__edge[data-id*=">"]')).toHaveCount(1);
    await expect(nameField(page)).toHaveValue("feeds");

    await panel(page).getByRole("button", { name: "Swap ends" }).click();
    await expect.poll(async () => (await seed.read(model)).edges.filter((each) => each.sourceId === ID.backup)).toHaveLength(1);
    await panel(page).getByRole("button", { name: "Delete" }).click();

    await expect.poll(async () => (await seed.read(model)).edges.map((each) => each.name).filter((name) => name === "feeds" || name === "second")).toEqual(["second"]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("a connection just made", () => {
  /** Connects the card that has the name to another, through the picker. */
  async function connect(page: Page, from: string, to: string) {
    await card(page, from).click();
    await page.keyboard.press("c");
    await page.getByRole("dialog", { name: "Connect to…" }).getByRole("combobox").fill(to);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  test("is selected, with its name ready to be typed", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    await connect(page, "Router", "Backup");

    await expect(panel(page).getByRole("heading", { name: "Router to Backup" })).toBeVisible();
    await expect(nameField(page)).toBeFocused();
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
    await page.keyboard.type("mirror");
    await expect.poll(async () => (await seed.read(model)).edges.map((each) => each.name)).toContain("mirror");
  });

  test("drawn by a drag from dot to card is selected too", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").hover();
    const from = await middle(card(page, "Router").locator('.react-flow__handle[data-handleid="right"]'));
    const to = await middle(card(page, "Backup"));

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();

    await expect(panel(page).getByRole("heading", { name: "Router to Backup" })).toBeVisible();
    await expect(nameField(page)).toBeFocused();
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
    // The panel has taken its room: both ends are still in sight, on what is left of the canvas. Measured, as a whole
    // card is not always reported as wholly in the window at a zoom that is not round.
    const canvas = (await page.locator("[data-canvas]").boundingBox())!;
    for (const end of ["Backup", "Router"]) {
      await expect
        .poll(async () => {
          const { x, y, width, height } = (await card(page, end).boundingBox())!;
          return x >= canvas.x && y >= canvas.y && x + width <= canvas.x + canvas.width && y + height <= canvas.y + canvas.height;
        })
        .toBe(true);
    }
  });

  test("of a type that is hidden, has that type shown", async ({ page, seed }) => {
    await openRack(page, seed);
    await page.getByRole("button", { name: /^Connections/ }).click();
    await page.getByRole("checkbox", { name: "No type" }).click();
    await page.keyboard.press("Escape");

    await connect(page, "Router", "Backup");

    await expect(connection(page, "Router to Backup")).toBeVisible();
    await expect(nameField(page)).toBeFocused();
  });

  test("that joins a line already there marks the line, and what is done in the panel reaches it alone", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    // Into the Rack, where the uplink goes too.
    await connect(page, "Router", "Database");

    const line = page.getByRole("group", { name: "2 connections from Router to Rack", exact: true });
    await expect(line.locator(".react-flow__edge-path")).toHaveAttribute("marker-end", /selected/);
    await expect(line.locator(".react-flow__edge-path")).toHaveCSS("stroke-width", "2px");
    // Not the line's selection, by which Delete on the canvas would take all it stands for.
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(0);
    await panel(page).getByRole("button", { name: "Delete" }).click();
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(5);
    expect((await seed.read(model)).edges.map((each) => each.name)).toContain("uplink");
  });

  test("is taken back by undo at once, the name not yet typed in, and the canvas has the keyboard", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await connect(page, "Router", "Backup");
    await expect(nameField(page)).toBeFocused();

    await page.keyboard.press("ControlOrMeta+z");

    await expect(connection(page, "Router to Backup")).toHaveCount(0);
    await expect(page.locator("[data-canvas]")).toBeFocused();
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(5);
  });

  test("keeps undo for its name once something has been typed there", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await connect(page, "Router", "Backup");
    await expect(nameField(page)).toBeFocused();

    await page.keyboard.type("x");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(500);

    await expect(connection(page, "Router to Backup")).toBeVisible();
    await expect(nameField(page)).toBeFocused();
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
  });

  const HUB = randomUUID();
  const screens = Array.from({ length: 14 }, () => randomUUID());
  const spare = randomUUID();
  // A hub in a room, three connections to each of 14 screens outside it, and one to a spare: the spare and three
  // screens are behind the card for the rest.
  const ROOM = randomUUID();
  const folded: Operation[] = [
    node(ROOM, "Room", 0, 0),
    node(HUB, "Hub", 0, 0, ROOM),
    node(spare, "Zulu", 800, 1600),
    edge(HUB, spare, "old"),
    ...screens.flatMap((id, n) => [
      node(id, `Screen ${String(n + 1).padStart(2, "0")}`, 800, n * 100),
      ...[1, 2, 3].map(() => edge(HUB, id)),
    ]),
  ];

  test("to a node behind the card for the rest, has its line there marked and its row in the panel", async ({ page, seed }) => {
    await openRack(page, seed, ROOM, folded);
    await expect(page.locator(".react-flow__node-more")).toBeVisible();

    await connect(page, "Hub", "Zulu");

    const current = panel(page).locator("[aria-current]");
    await expect(current).toHaveAccessibleName("From Hub to Zulu, at the top");
    await expect(current).toBeFocused();
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
    await expect(page.locator(".react-flow__node-more")).toBeInViewport({ ratio: 1 });
  });
});

test.describe("the toolbar and its menus", () => {
  test("the Connections button has its name beside it where there is room", async ({ page, seed }) => {
    await openRack(page, seed);
    const button = page.getByRole("button", { name: /^Connections/ });

    expect((await box(button)).width).toBeGreaterThan(90);
    await page.setViewportSize({ width: 390, height: 700 });
    expect((await box(button)).width).toBeLessThan(50);
    await expect(button).toBeInViewport({ ratio: 1 });
  });

  test("a list of 20 types is cut through its last row, so that it is seen to go on", async ({ page, seed }) => {
    const typed = Array.from({ length: 20 }, (_, n): Operation => ({
      op: "addEdge",
      edge: { id: randomUUID(), sourceId: ID.router, targetId: ID.backup, type: `kind ${n + 1}`, name: "", color: null, pattern: null, properties: {} },
    }));
    await page.setViewportSize({ width: 1440, height: 700 });
    await openRack(page, seed, undefined, [...RACK.slice(0, 8), ...typed]);

    await page.getByRole("button", { name: /^Connections/ }).click();
    const list = page.getByRole("list", { name: "Types shown" });
    const popover = page.getByRole("dialog", { name: "Connections" });

    const shown = () =>
      list.evaluate((list) => {
        // Both ends from where they are painted: a popup still growing into place paints smaller than it is laid out.
        const end = list.getBoundingClientRect().bottom;
        const cut = [...list.children].find((row) => row.getBoundingClientRect().bottom > end + 1)!.getBoundingClientRect();
        return { part: (end - cut.top) / cut.height, more: list.scrollHeight > list.clientHeight };
      });
    // The popup grows into place as it opens, and is measured once it has.
    await atRest(page);
    await expect.poll(async () => (await shown()).part).toBeGreaterThan(0.3);
    expect((await shown()).part).toBeLessThan(0.7);
    expect((await shown()).more).toBe(true);
    // As tall as the window allows: what is left below is less than a row and the margin.
    await expect.poll(async () => 700 - ((await box(popover)).y + (await box(popover)).height)).toBeLessThan(44);
    expect((await box(popover)).y + (await box(popover)).height).toBeLessThanOrEqual(693);

    await page.setViewportSize({ width: 1440, height: 1200 });
    await expect.poll(() => list.evaluate((list) => list.scrollHeight - list.clientHeight)).toBeLessThanOrEqual(0);
  });

  test("a list of types keeps its place when one of them is ticked", async ({ page, seed }) => {
    const typed = Array.from({ length: 20 }, (_, n): Operation => ({
      op: "addEdge",
      edge: { id: randomUUID(), sourceId: ID.router, targetId: ID.backup, type: `kind ${n + 1}`, name: "", color: null, pattern: null, properties: {} },
    }));
    await page.setViewportSize({ width: 1440, height: 700 });
    await openRack(page, seed, undefined, [...RACK.slice(0, 8), ...typed]);
    await page.getByRole("button", { name: /^Connections/ }).click();
    const list = page.getByRole("list", { name: "Types shown" });
    const at = () => list.evaluate((list) => list.scrollTop);
    // A click on what is still growing into place is tried again, scrolled another way, which would move the list.
    await atRest(page);
    await list.evaluate((list) => (list.scrollTop = list.scrollHeight));
    const before = await at();
    expect(before).toBeGreaterThan(100);

    await list.getByRole("checkbox").last().click();

    await expect(list.getByRole("checkbox").last()).not.toBeChecked();
    expect(await at()).toBe(before);
  });

  test("the Connections button says itself once, and its dot stands clear of the word", async ({ page, seed }) => {
    await openRack(page, seed);
    const button = page.getByRole("button", { name: /^Connections/ });
    await button.hover();
    await page.waitForTimeout(1000);
    await expect(page.getByText("Connections", { exact: true }).filter({ visible: true })).toHaveCount(1);

    await button.click();
    await page.getByRole("checkbox", { name: "No type" }).click();
    await page.keyboard.press("Escape");

    const [word, dot] = await Promise.all([box(button.locator("span").first()), box(button.locator("[data-some-hidden]"))]);
    expect(dot.x - (word.x + word.width)).toBeGreaterThanOrEqual(3);
  });

  test("menus show the key for each thing that has one", async ({ page, seed }) => {
    await openRack(page, seed, ID.rack);
    await card(page, "Server, 2 inside").click({ button: "right" });

    for (const [item, keys, written] of [
      ["Open", "O", "O"],
      ["Rename", "Enter", "Enter"],
      ["Connect to…", "C", "C"],
      ["Duplicate", /\+D$/, /D$/],
      ["Move into…", "M", "M"],
      ["Delete", /Delete|Backspace/, /Del|⌫/],
    ] as const) {
      const row = page.getByRole("menuitem", { name: item, exact: true });
      await expect(row).toHaveAttribute("aria-keyshortcuts", keys);
      await expect(row.locator("kbd")).toHaveText(written);
    }
    await expect(page.getByRole("menuitem", { name: "Move out", exact: true }).locator("kbd")).toHaveCount(0);
    // A menu stands outside the page's landmarks, as menus do.
    await expectAccessible(page, ["region"]);
  });

  test("? lists every shortcut, and Escape gives the keyboard back", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").focus();

    await page.keyboard.press("?");

    const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    for (const says of [/Search the whole model/, /Add a node/, /Connect the selected node/, /Undo/, /Zoom to fit/, /Go up a layer/, /This list/]) {
      await expect(dialog.getByRole("term").filter({ hasText: says })).toHaveCount(1);
    }
    await expectAccessible(page);
    await page.keyboard.press("n");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(card(page, "Router")).toBeFocused();
    await expect(cards(page)).toHaveCount(4);
  });

  test("? in a field is a question mark", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    await nameField(page).focus();
    await nameField(page).evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(99, 99));

    await page.keyboard.press("?");

    await expect(nameField(page)).toHaveValue("Router?");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("a new or copied node", () => {
  // A line along the middle of the view, between two cards far to either side.
  const WEST = randomUUID();
  const EAST = randomUUID();
  const across: Operation[] = [node(WEST, "West", 0, 0), node(EAST, "East", 960, 0), edge(WEST, EAST)];

  /** Whether the card with this name has any of the line under it, or within a margin of it. */
  async function onLine(page: Page, name: string): Promise<boolean> {
    const [shown, line] = await Promise.all([box(card(page, name)), box(page.locator(".react-flow__edge-path"))]);
    return shown.y < line.y + line.height && shown.y + shown.height > line.y && shown.x < line.x + line.width && shown.x + shown.width > line.x;
  }

  test("is not put on a line when there is room beside it", async ({ page, seed }) => {
    await openRack(page, seed, undefined, across);

    await page.keyboard.press("n");
    await page.keyboard.press("Enter");

    expect(await onLine(page, "New node")).toBe(false);
  });

  test("nor is a copy", async ({ page, seed }) => {
    // Room below the original is what a copy would otherwise take, and the line runs through it.
    const [left, right] = [randomUUID(), randomUUID()];
    await openRack(page, seed, undefined, [
      node(WEST, "West", 0, 80),
      node(EAST, "East", 960, 80),
      edge(WEST, EAST),
      node(left, "Original", 480, 0),
      node(right, "Spare", 480, 400),
    ]);
    await card(page, "Original").click();

    await page.keyboard.press("ControlOrMeta+d");

    await expect(page.locator(".react-flow__node")).toHaveCount(5);
    const copy = page.locator(".react-flow__node.selected");
    const [shown, line] = await Promise.all([box(copy), box(page.locator(".react-flow__edge-path"))]);
    expect(shown.y + shown.height < line.y || shown.y > line.y + line.height).toBe(true);
  });

  test("put down by a double click goes where it was pointed at", async ({ page, seed }) => {
    await openRack(page, seed, undefined, across);
    const line = await box(page.locator(".react-flow__edge-path"));

    await page.mouse.dblclick(line.x + line.width / 2, line.y + 30);
    await page.keyboard.press("Enter");

    const at = await middle(card(page, "New node"));
    expect(Math.abs(at.y - (line.y + 30))).toBeLessThan(10);
  });
});

test("search takes wifi and wi-fi as the same", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [node(randomUUID(), "Wi-Fi point", 0, 0), node(randomUUID(), "wifi extender", 0, 200)]);

  for (const query of ["wifi", "wi-fi"]) {
    await page.keyboard.press("/");
    await page.getByRole("combobox").fill(query);
    await expect(page.getByRole("option")).toHaveCount(2);
    await expect(page.locator("mark")).toHaveText(["wifi", "Wi-Fi"], { ignoreCase: true });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
