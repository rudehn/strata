// What a layer leaves out, and says that it does: connections of the open node itself, hidden types, and the nodes
// outside that there is no room for.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, connection, edge, node, openRack } from "./rack.ts";

const [TRAY, SINK, TAP, SHED] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const feeds = Array.from({ length: 40 }, () => randomUUID());
const feed = (n: number) => `Feed ${String(n + 1).padStart(2, "0")}`;

/** A Tray with a Sink and a Tap in it, and a Shed beside it. */
const TRAY_AND_SHED: Operation[] = [
  node(TRAY, "Tray", 0, 0),
  node(SHED, "Shed", 400, 0),
  node(SINK, "Sink", 0, 0, TRAY),
  node(TAP, "Tap", 0, 240, TRAY),
  edge(SINK, TAP, "pipe"),
];

const typed = (source: string, target: string, type: string, name = ""): Operation => ({
  op: "addEdge",
  edge: { id: randomUUID(), sourceId: source, targetId: target, type, name, color: null, pattern: null, properties: {} },
});

/** The first `count` feeds, each leading into the Sink. */
const fed = (count: number, type = ""): Operation[] =>
  feeds.slice(0, count).flatMap((id, n) => [node(id, feed(n), 800, n * 100), typed(id, SINK, type, `run ${n + 1}`)]);

const notes = (page: Page) => page.locator("[data-layer-notes]");
const panel = (page: Page) => page.getByRole("complementary");
const rows = (list: Locator) => list.getByRole("button");
const more = (page: Page, count: number) => card(page, `${count} more, outside Tray`);

test.describe("the open node's own connections", () => {
  const own: Operation[] = [
    ...TRAY_AND_SHED,
    edge(TRAY, SHED, "lends"),
    edge(SHED, TRAY, "returns"),
    edge(TRAY, SHED),
  ];

  test("are said at the top left, listed in the panel, and each can be gone to", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, own);
    const note = page.getByRole("button", { name: "3 connections of Tray itself are not shown here" });

    await expect(note).toBeVisible();
    const [at, canvas] = await Promise.all([note.boundingBox(), page.locator("[data-canvas]").boundingBox()]);
    expect(at!.x - canvas!.x).toBeLessThan(16);
    expect(at!.y - canvas!.y).toBeLessThan(16);
    await expectAccessible(page);

    await note.click();
    const list = panel(page).getByRole("list", { name: "Connections" });
    await expect(rows(list)).toHaveCount(3);
    await expectAccessible(page);

    await list.getByRole("button", { name: "From Shed to Tray: returns" }).click();
    await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
    await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("returns");
  });

  test("are listed from the keyboard too, and Escape goes back to the note", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, own);
    const note = page.getByRole("button", { name: "3 connections of Tray itself are not shown here" });

    await note.focus();
    await page.keyboard.press("Enter");
    await expect(rows(panel(page).getByRole("list", { name: "Connections" }))).toHaveCount(3);
    await panel(page).getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("Escape");

    await expect(panel(page)).toHaveCount(0);
    await expect(note).toBeFocused();
  });

  test("leave what is at the top under them in view as a layer opens", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, own);

    const [note, sink] = await Promise.all([notes(page).boundingBox(), card(page, "Sink").boundingBox()]);

    expect(sink!.y).toBeGreaterThanOrEqual(note!.y + note!.height);
  });
});

test.describe("hidden types", () => {
  const hide = async (page: Page, model: string, types: string[]) => {
    await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [
      `strata:hidden-types:${model}`,
      JSON.stringify(types),
    ]);
    await page.reload();
  };

  test("are named, and Show all brings them back and leaves the keyboard on the canvas", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, typed(SHED, SINK, "wi-fi")]);
    await hide(page, model, ["wi-fi"]);

    await expect(notes(page)).toContainText("wi-fi hidden");
    await expect(card(page, "Shed, outside Tray")).toHaveCount(0);
    await expectAccessible(page);

    await notes(page).getByRole("button", { name: "Show all" }).press("Enter");

    await expect(card(page, "Shed, outside Tray")).toBeVisible();
    await expect(notes(page)).toHaveCount(0);
    await expect(page.locator("[data-canvas]")).toBeFocused();
  });

  test("two are both named, and of many the two most used and how many more", async ({ page, seed }) => {
    const types = ["cable", "cable", "cable", "wi-fi", "wi-fi", "radio", "fiber", "usb"];
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...types.map((type) => typed(SHED, SINK, type))]);

    await hide(page, model, ["cable", "wi-fi"]);
    await expect(notes(page)).toContainText("cable and wi-fi hidden");
    await hide(page, model, ["cable", "wi-fi", "radio", "fiber", "usb"]);
    await expect(notes(page)).toContainText("cable, wi-fi and 3 more hidden");
  });
});

test.describe("more outside than a side has room for", () => {
  test("is behind one card, which lists its connections", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(28)]);

    await expect(more(page, 17)).toBeVisible();
    await expect(page.locator(".react-flow__node-standIn")).toHaveCount(11);
    await expectAccessible(page);

    await more(page, 17).click();

    await expect(more(page, 17)).toHaveClass(/selected/);
    await expect(panel(page).getByRole("heading", { name: "17 more" })).toBeVisible();
    const list = panel(page).getByRole("list", { name: "Connections" });
    await expect(rows(list)).toHaveCount(17);
    await expect(rows(list).first()).toHaveAccessibleName("From Feed 12 to Sink: run 12");
    await expectAccessible(page);

    // The card cannot be opened.
    await more(page, 17).dblclick();
    await expect(page).toHaveURL(new RegExp(`/${TRAY}$`));
    await page.locator(".react-flow__pane").click({ position: { x: 5, y: 500 } });
    await expect(panel(page)).toHaveCount(0);
  });

  test("of a very long list the first are shown until all are asked for", async ({ page, seed }) => {
    const twice = feeds.slice(0, 40).map((id, n) => typed(id, TAP, "", `second ${n + 1}`));
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(40), ...twice]);

    await more(page, 29).click();
    const list = panel(page).getByRole("list", { name: "Connections" });
    await expect(rows(list)).toHaveCount(50);
    await panel(page).getByRole("button", { name: "Show all 58" }).click();

    await expect(rows(list)).toHaveCount(58);
  });

  test("is picked by the keyboard, and has no other command", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);

    await more(page, 2).focus();
    for (const key of ["c", "o", "m", "e"]) await page.keyboard.press(key);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(rows(panel(page).getByRole("list", { name: "Connections" }))).toHaveCount(2);
    await expect(more(page, 2)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows(panel(page).getByRole("list", { name: "Connections" })).first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(more(page, 2)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/${TRAY}$`));
  });

  test("has a menu to list them, and nothing can be connected to or from it", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);

    await more(page, 2).click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["List connections"]);
    await page.getByRole("menuitem").click();
    await expect(rows(panel(page).getByRole("list", { name: "Connections" }))).toHaveCount(2);

    const from = (await card(page, "Tap").locator(".react-flow__handle").first().boundingBox())!;
    const onto = (await more(page, 2).boundingBox())!;
    const lines = await page.locator(".react-flow__edge").count();
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(onto.x + onto.width / 2, onto.y + onto.height / 2, { steps: 8 });
    await expect(more(page, 2).locator(".strata-target")).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator(".react-flow__edge")).toHaveCount(lines);
  });

  test("stand-ins have no grabbing hand, and the card for the rest is one to press", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);

    await expect(card(page, `${feed(0)}, outside Tray`)).toHaveCSS("cursor", "default");
    await expect(more(page, 2)).toHaveCSS("cursor", "pointer");
    await expect(card(page, "Sink")).toHaveCSS("cursor", "grab");
  });

  test("a search for a node behind it goes to where the node is", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);

    await page.keyboard.press("/");
    await page.getByRole("combobox").fill(feed(12));
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(new RegExp(`/models/${model}$`));
    await expect(card(page, feed(12))).toHaveClass(/selected/);
  });

  for (const byKey of [true, false]) {
    test(`a connection behind it, searched for and chosen by ${byKey ? "key" : "pointer"}, is shown in its line's list`, async ({
      page,
      seed,
    }) => {
      // All behind the card lead to the Sink, which is one line of more connections than the panel is high.
      const twice = feeds.slice(11, 40).map((id, n) => typed(id, SINK, "", `again ${n + 1}`));
      // The first 11 have the most, so that they are the ones shown.
      const busy = feeds.slice(0, 11).flatMap((id) => [typed(id, TAP, ""), typed(id, TAP, "")]);
      await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(40), ...twice, ...busy]);

      await page.keyboard.press("/");
      await page.getByRole("combobox").fill("again 29");
      if (byKey) await page.keyboard.press("Enter");
      else await page.getByRole("option").first().click();

      await expect(page).toHaveURL(new RegExp(`/${TRAY}$`));
      const list = panel(page).getByRole("list", { name: "Selected connections" });
      await expect(rows(list)).toHaveCount(58);
      const row = list.getByRole("button", { name: `From ${feed(39)} to Sink: again 29` });
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(row).toBeInViewport({ ratio: 1 });
      if (byKey) await expect(row).toBeFocused();
      else await expect(row).not.toBeFocused();
      await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
      await expectAccessible(page);

      // From that list, on to where it is drawn alone.
      await row.click();
      await expect(page).not.toHaveURL(new RegExp(`/${TRAY}$`));
      await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("again 29");
    });
  }

  test("the focus of what is folded away goes to the card", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(12)]);
    await card(page, `${feed(11)}, outside Tray`).focus();

    await seed.change(model, [node(feeds[12]!, feed(12), 0, 900), typed(feeds[12]!, SINK, ""), typed(feeds[12]!, TAP, "")]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(more(page, 2)).toBeFocused();
  });

  test("the focus of a line folded away goes to the card", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(12), typed(feeds[11]!, SINK, "", "other")]);
    // Its two connections are two lines, which become one with what else is behind the card.
    await connection(page, `${feed(11)} to Sink: other`).focus();

    // Every other one gets more than it has, and a 13th comes.
    await seed.change(model, [
      node(feeds[12]!, feed(12), 0, 900),
      ...[...feeds.slice(0, 11), feeds[12]!].flatMap((id) => [1, 2, 3].map(() => typed(id, TAP, ""))),
    ]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(page.locator(".react-flow__node-more")).toBeFocused();
  });

  test("the focus of the card goes to the first it stood for, once all have room", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);
    await more(page, 2).focus();

    await seed.change(model, [{ op: "removeNode", id: feeds[0]! }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(card(page, `${feed(11)}, outside Tray`)).toBeFocused();
  });

  test("when another tab takes the 13th away, the card goes and all are shown", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);
    await more(page, 2).click();
    await expect(panel(page)).toBeVisible();

    await seed.change(model, [{ op: "removeNode", id: feeds[0]! }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(page.locator(".react-flow__node-standIn")).toHaveCount(12);
    await expect(page.locator(".react-flow__node-more")).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
  });
});
