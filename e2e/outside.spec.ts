// What a layer leaves out, and says that it does: connections of the open node itself, hidden types, and the nodes
// outside that there is no room for.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import { card, combined, connection, edge, node, openRack } from "./rack.ts";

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
/** The part of each row that goes to a node, not the button beside it that shows the connection. */
const rows = (list: Locator) => list.getByRole("button", { name: /^(From|To)/ });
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

    await list.getByRole("button", { name: "Show the connection from Shed, at the top, to Tray: returns" }).click();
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
    // Tall enough that all of it fills the canvas from top to bottom, on a window so low that the margin left about it
    // is narrower than the note is high.
    await page.setViewportSize({ width: 1280, height: 420 });
    await openRack(page, seed, TRAY, [...own, { op: "updateNode", id: TAP, set: { y: 3000 } }]);

    const [note, sink] = await Promise.all([notes(page).boundingBox(), card(page, "Sink").boundingBox()]);

    expect(sink!.y).toBeGreaterThanOrEqual(note!.y + note!.height);
  });
});

test.describe("a list of the open node's own connections", () => {
  const own: Operation[] = [...TRAY_AND_SHED, edge(TRAY, SHED, "lends"), edge(SHED, TRAY, "returns")];
  const removeOwn = own.slice(-2).map((added) => ({ op: "removeEdge" as const, id: (added as { edge: { id: string } }).edge.id }));
  const note = (page: Page) => page.getByRole("button", { name: "2 connections of Tray itself are not shown here" });

  for (const held of ["a row", "the note"]) {
    test(`goes with the last of them, and the keyboard on ${held} to the canvas`, async ({ page, seed }) => {
      const model = await openRack(page, seed, TRAY, own);
      await note(page).press("Enter");
      const first = rows(panel(page).getByRole("list", { name: "Connections" })).first();
      await expect(first).toBeVisible();
      if (held === "a row") await first.focus();
      else await expect(note(page)).toBeFocused();

      await seed.change(model, removeOwn);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));

      await expect(panel(page)).toHaveCount(0);
      await expect(page.locator("[data-canvas]")).toBeFocused();
    });
  }

  test("does not come back when there are some again", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, own);
    await note(page).click();
    await expect(panel(page)).toBeVisible();
    await seed.change(model, removeOwn);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(panel(page)).toHaveCount(0);

    await seed.change(model, [edge(TRAY, SHED, "lends"), edge(SHED, TRAY, "returns")]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(note(page)).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
  });
});

test.describe("rows of connections", () => {
  const long = "the one that goes the long way round by the back of the shed and in at the top";
  const alike: Operation[] = [
    ...TRAY_AND_SHED,
    typed(TRAY, SHED, "cable"),
    typed(TRAY, SHED, "fiber"),
    typed(SHED, TRAY, "wi-fi", "Guest"),
    edge(TRAY, SHED),
    typed(SHED, SINK, "cable", long),
    typed(SHED, SINK, "fiber"),
  ];

  test("say what each connection is called, in the words of the lines", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, alike);

    await page.getByRole("button", { name: "4 connections of Tray itself are not shown here" }).click();
    const list = panel(page).getByRole("list", { name: "Connections" });
    for (const name of [
      "From Shed, at the top, to Tray: Guest (wi-fi)",
      "From Tray to Shed, at the top",
      "From Tray to Shed, at the top: cable",
      "From Tray to Shed, at the top: fiber",
    ]) {
      await expect(list.getByRole("button", { name, exact: true })).toBeVisible();
    }

    await card(page, "Sink").click();
    const cut = panel(page).getByRole("button", { name: `From Shed, at the top: ${long} (cable)`, exact: true });
    await expect(cut).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "From Shed, at the top: fiber", exact: true })).toBeVisible();
    const words = cut.getByTitle(`${long} (cable)`);
    expect(await words.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    expect((await words.boundingBox())!.height).toBeLessThan(20);
    await expectAccessible(page);
  });
});

test.describe("the notes", () => {
  test("are alike: one size of text, one height, and a sign on the one that opens a list", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, edge(TRAY, SHED), typed(SHED, SINK, "wi-fi")]);
    await page.evaluate((key) => localStorage.setItem(key, '["wi-fi"]'), `strata:hidden-types:${model}`);
    await page.reload();
    await expect(notes(page)).toContainText("wi-fi hidden");

    const own = page.getByRole("button", { name: "1 connection of Tray itself is not shown here" });
    const all = notes(page).getByRole("button", { name: "Show all" });
    const said = notes(page).getByText("wi-fi hidden");
    const [hidden, mine] = await Promise.all([said.locator("..").boundingBox(), own.boundingBox()]);
    expect(hidden!.height).toBe(mine!.height);
    const look = (element: Element) => {
      const { fontSize, fontWeight } = getComputedStyle(element);
      return `${fontSize} ${fontWeight}`;
    };
    expect(await all.evaluate(look)).toBe(await said.evaluate(look));
    expect(await own.evaluate(look)).toBe(await said.evaluate(look));
    await expect(own.locator("svg")).toBeVisible();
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

    await zoomToFit(page);
    await more(page, 17).click();

    await expect(more(page, 17)).toHaveClass(/selected/);
    await expect(panel(page).getByRole("heading", { name: "17 more" })).toBeVisible();
    const list = panel(page).getByRole("list", { name: "Connections" });
    await expect(rows(list)).toHaveCount(17);
    await expect(rows(list).first()).toHaveAccessibleName("From Feed 12, at the top, to Sink: run 12");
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

    await zoomToFit(page);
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

    await zoomToFit(page);
    await more(page, 2).click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveCount(1);
    await expect(page.getByRole("menuitem")).toHaveAccessibleName("List connections");
    await page.getByRole("menuitem").click();
    await expect(rows(panel(page).getByRole("list", { name: "Connections" }))).toHaveCount(2);

    const from = (await card(page, "Tap").locator(".react-flow__handle").first().boundingBox())!;
    const onto = (await more(page, 2).boundingBox())!;
    const lines = await page.locator(".react-flow__edge").count();
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    const [x, y] = [onto.x + onto.width / 2, onto.y + onto.height / 2];
    await page.mouse.move(x, y, { steps: 8 });
    // The line drawn ends under the pointer: on a card it would go to, it would end at the border.
    const preview = page.locator(".react-flow__connection-path");
    await expect
      .poll(() =>
        preview.evaluate(
          (path: SVGPathElement, [x, y]) => {
            const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
            return Math.hypot(end.x - x!, end.y - y!);
          },
          [x, y],
        ),
      )
      .toBeLessThan(4);
    await page.mouse.up();
    await expect(page.locator(".react-flow__edge")).toHaveCount(lines);
  });

  test("stand-ins have no grabbing hand, and the card for the rest is one to press", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);

    // It has the sign of the list it opens, where the others have the arrow to elsewhere.
    await expect(more(page, 2).locator("svg.lucide-list")).toBeVisible();
    await expect(card(page, `${feed(0)}, outside Tray`).locator("svg.lucide-arrow-up-right")).toBeVisible();

    await expect(card(page, `${feed(0)}, outside Tray`)).toHaveCSS("cursor", "pointer");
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
      const row = list.getByRole("button", { name: `From ${feed(39)}, at the top, to Sink: again 29`, exact: true });
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(row).toBeInViewport({ ratio: 1 });
      if (byKey) await expect(row).toBeFocused();
      else await expect(row).not.toBeFocused();
      await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
      await expectAccessible(page);

      // From that list, on to where it is drawn alone, by the button beside the row.
      const onward = list.getByRole("button", { name: `Show the connection from ${feed(39)}, at the top, to Sink: again 29`, exact: true });
      if (byKey) {
        await page.keyboard.press("Tab");
        await expect(onward).toBeFocused();
        await page.keyboard.press("Enter");
      } else await onward.click();
      await expect(page).not.toHaveURL(new RegExp(`/${TRAY}$`));
      await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("again 29");
    });
  }

  const search = async (page: Page, name: string) => {
    await page.keyboard.press("/");
    await page.getByRole("combobox").fill(name);
    await page.keyboard.press("Enter");
  };
  // As above: 58 connections behind the card, all in one line.
  const lineOfMany = () => [
    ...TRAY_AND_SHED,
    ...fed(40),
    ...feeds.slice(11, 40).map((id, n) => typed(id, SINK, "", `again ${n + 1}`)),
    ...feeds.slice(0, 11).flatMap((id) => [typed(id, TAP, ""), typed(id, TAP, "")]),
  ];
  const marked = (page: Page) => panel(page).locator("[aria-current]");

  for (const first of ["searched for", "clicked"]) {
    test(`a second connection of its line, after the line was ${first}, is shown here too`, async ({ page, seed }) => {
      await openRack(page, seed, TRAY, lineOfMany());
      if (first === "searched for") await search(page, "again 29");
      else await connection(page, "29 more to Sink").or(combined(page, 58, "29 more to Sink")).press("Enter");
      const list = panel(page).getByRole("list", { name: "Selected connections" });
      await expect(rows(list)).toHaveCount(58);
      await page.locator("[data-canvas]").focus();

      await search(page, "again 28");

      await expect(marked(page)).toHaveAccessibleName(`From ${feed(38)}, at the top, to Sink: again 28`);
      await expect(marked(page)).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`/${TRAY}$`));
    });
  }

  test("a connection of a hidden type behind it brings the type back and is marked", async ({ page, seed }) => {
    const spare = typed(feeds[12]!, SINK, "spare", "kept aside");
    // Those shown have more than the one behind the card will have with its type back.
    const busy = feeds.slice(0, 11).flatMap((id) => [typed(id, TAP, ""), typed(id, TAP, "")]);
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13), ...busy, spare]);
    await page.evaluate((key) => localStorage.setItem(key, '["spare"]'), `strata:hidden-types:${model}`);
    await page.reload();
    await expect(more(page, 2)).toBeVisible();

    await search(page, "kept aside");

    await expect(marked(page)).toHaveAccessibleName(`From ${feed(12)}, at the top, to Sink: kept aside (spare)`);
    await expect(page).toHaveURL(new RegExp(`/${TRAY}$`));
    await expect(notes(page)).toHaveCount(0);
  });

  test("its list shows which way each goes, by the end that is deep inside a node behind it", async ({ page, seed }) => {
    const busy = feeds.slice(0, 11).flatMap((id) => [typed(id, TAP, ""), typed(id, TAP, ""), typed(id, TAP, "")]);
    const pipe = randomUUID();
    const deep = [
      node(pipe, "Pipe", 0, 0, feeds[11]),
      typed(pipe, SINK, "", "out one"),
      typed(pipe, SINK, "", "out two"),
      typed(TAP, pipe, "", "back"),
    ];
    const shown = feeds.slice(0, 11).map((id, n) => [node(id, feed(n), 800, n * 100), typed(id, SINK, "")]);
    const last = [node(feeds[11]!, feed(11), 800, 1100), node(feeds[12]!, feed(12), 800, 1200), typed(feeds[12]!, SINK, "")];
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...shown.flat(), ...busy, ...last, ...deep]);

    await zoomToFit(page);
    await more(page, 2).click();

    const found = rows(panel(page).getByRole("list", { name: "Connections" }));
    await expect(found).toHaveCount(4);
    expect(await found.evaluateAll((all) => all.map((row) => row.getAttribute("aria-label")))).toEqual([
      `From ${feed(12)}, at the top, to Sink`,
      "From Pipe, in Feed 12, to Sink: out one",
      "From Pipe, in Feed 12, to Sink: out two",
      "From Tap to Pipe, in Feed 12: back",
    ]);
    const arrows = await found.evaluateAll((all) =>
      all.map((row) => (row.querySelector("svg")!.classList.contains("lucide-arrow-left") ? "left" : "right")),
    );
    // As the layer sees them, whichever end of each is deep inside what is behind the card.
    expect(arrows).toEqual(["left", "left", "left", "right"]);
  });

  test("its list does not come back with another card for the rest", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);
    await zoomToFit(page);
    await more(page, 2).click();
    await expect(panel(page)).toBeVisible();
    await seed.change(model, [{ op: "removeNode", id: feeds[0]! }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(panel(page)).toHaveCount(0);

    await seed.change(model, fed(1));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(more(page, 2)).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
  });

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
    await zoomToFit(page);
    await more(page, 2).click();
    await expect(panel(page)).toBeVisible();

    await seed.change(model, [{ op: "removeNode", id: feeds[0]! }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(page.locator(".react-flow__node-standIn")).toHaveCount(12);
    await expect(page.locator(".react-flow__node-more")).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
  });
});

test.describe("a selected line that another tab adds to", () => {
  const POT = randomUUID();
  const two: Operation[] = [...TRAY_AND_SHED, node(POT, "Pot", 0, 0, SHED), typed(POT, SINK, "a"), typed(POT, SINK, "b")];

  test("is let go, so that Delete takes nothing unseen", async ({ page, seed }) => {
    const model = await openRack(page, seed, TRAY, two);
    await page.getByRole("group", { name: /from Pot|from Shed/ }).press("Enter");
    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
    await expect(panel(page)).toBeVisible();

    await seed.change(model, [typed(POT, SINK, "c")]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(page.locator(".react-flow__edge.selected")).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    await page.keyboard.press("Delete");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect((await seed.read(model)).edges).toHaveLength(4);
  });

  const newcomers: [string, Operation[], RegExp, Operation[]][] = [
    ["another joins it", two.slice(0, -1), /from Pot|from Shed/, [typed(POT, SINK, "c")]],
    [
      "a 13th card folds its end",
      [...TRAY_AND_SHED, ...fed(12)],
      /from Feed 12 to Sink/,
      [node(feeds[12]!, feed(12), 800, 1200), typed(feeds[12]!, SINK, "")],
    ],
  ];

  for (const [cause, start, name, change] of newcomers) {
    test(`keeps the panel of its one connection as ${cause}, for all that is typed there`, async ({ page, seed }) => {
      const model = await openRack(page, seed, TRAY, start);
      await page.getByRole("group", { name }).press("Enter");
      const field = panel(page).getByRole("textbox", { name: "Name" });
      await field.focus();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Main");

      await seed.change(model, change);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      const combinedLine = page.locator('.react-flow__edge[data-id*=">"]');
      await expect(combinedLine).toHaveCount(1);
      await page.keyboard.type(" fee");

      await expect(field).toBeFocused();
      await expect(field).toHaveValue("Main fee");
      await expect
        .poll(async () => (await seed.read(model)).edges.map((each) => each.name))
        .toContain("Main fee");
      // Back to the line it is now part of.
      await page.keyboard.press("Escape");
      await expect(combinedLine).toBeFocused();
    });
  }
});

test.describe("what is picked or gone to", () => {
  /** Drags the canvas by its empty top right, as far as asked, in as many goes as that takes. */
  async function pan(page: Page, dx: number, dy: number): Promise<void> {
    const box = (await page.locator("[data-canvas]").boundingBox())!;
    const goes = Math.ceil(Math.max(Math.abs(dx) / (box.width / 3), Math.abs(dy) / (box.height / 3), 1));
    for (let go = 0; go < goes; go++) {
      const from = { x: box.x + box.width / 2, y: box.y + 20 };
      await page.mouse.move(dx > 0 ? box.x + 20 : box.x + box.width - 20, from.y);
      await page.mouse.down();
      await page.mouse.move((dx > 0 ? box.x + 20 : box.x + box.width - 20) + dx / goes, from.y + dy / goes, { steps: 5 });
      await page.mouse.up();
    }
  }

  test("a picked card for the rest is brought into view, past the panel it opens", async ({ page, seed }) => {
    // They lead out, so the card is on the right, where the panel opens.
    const out = feeds.slice(0, 13).flatMap((id, n) => [node(id, feed(n), 800, n * 100), typed(SINK, id, "")]);
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...out]);
    await zoomToFit(page);
    const rest = more(page, 2);
    const canvas = page.locator("[data-canvas]");
    const [at, box] = [(await rest.boundingBox())!, (await canvas.boundingBox())!];
    await pan(page, box.x + box.width - 8 - (at.x + at.width), 0);

    await rest.click();

    await expect(panel(page)).toBeVisible();
    await expect(rest).toBeInViewport({ ratio: 0.99 });
    await expect
      .poll(async () => {
        const [card, left] = await Promise.all([rest.boundingBox(), canvas.boundingBox()]);
        return card!.x + card!.width - (left!.x + left!.width);
      })
      .toBeLessThanOrEqual(0);
  });

  test("the ends of the line of a connection gone to are brought into view", async ({ page, seed }) => {
    await openRack(page, seed, TRAY, [...TRAY_AND_SHED, ...fed(13)]);
    const box = (await page.locator("[data-canvas]").boundingBox())!;
    await pan(page, box.width, box.height);
    await expect(card(page, "Sink")).not.toBeInViewport();

    // Twice between the same two, for a line that stands for several.
    await page.keyboard.press("/");
    await page.getByRole("combobox").fill("run 13");
    await page.keyboard.press("Enter");

    await expect(card(page, "Sink")).toBeInViewport({ ratio: 0.99 });
    await expect(more(page, 2)).toBeInViewport({ ratio: 0.99 });
  });
});
