import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { finger } from "./finger.ts";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, combined, connection, ID, node, openRack, RACK } from "./rack.ts";

const typed = (sourceId: string, targetId: string, type: string, name = ""): Operation => ({
  op: "addEdge",
  edge: { id: randomUUID(), sourceId, targetId, type, name, color: null, pattern: null, properties: {} },
});

// The rack's five connections have no type. These add two that are cabling and one that is power, at the top and
// between layers.
const MODEL: Operation[] = [
  ...RACK,
  typed(ID.router, ID.laptop, "cabling", "patch"),
  typed(ID.router, ID.web, "cabling"),
  typed(ID.backup, ID.router, "power", "feeds"),
];

const button = (page: Page) => page.getByRole("button", { name: /^Connections/ });
const popover = (page: Page) => page.getByRole("dialog", { name: "Connections" });
const box = (page: Page, type: string) => popover(page).getByRole("checkbox", { name: type, exact: true });
const lines = (page: Page) => page.locator(".react-flow__edge");
const panel = (page: Page) => page.getByRole("complementary");
/** The Router's two lines into the Rack as one: a cabling one and one of no type. */
const bothKinds = (page: Page) => page.getByRole("group", { name: "Connections from Router to Rack: cabling, no type", exact: true });
// A short line lies under its own name, which is then what is clicked.
const named = (page: Page, name: string) => page.locator(".strata-edge-name", { hasText: name });

/** Hides these, or shows them again. */
async function toggle(page: Page, ...types: string[]): Promise<void> {
  await button(page).click();
  for (const type of types) await box(page, type).click();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
}

test("the types in the model are listed with how many of each, and hiding one takes its connections from the canvas", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await expect(lines(page)).toHaveCount(5);
  await expect(button(page)).toHaveAccessibleName("Connections");

  await button(page).click();
  await expect(popover(page).getByRole("checkbox")).toHaveCount(3);
  await expect(box(page, "cabling")).toHaveAccessibleDescription("2 connections");
  await expect(box(page, "power")).toHaveAccessibleDescription("1 connection");
  await expect(box(page, "No type")).toHaveAccessibleDescription("5 connections");
  await expect(box(page, "cabling")).toBeChecked();
  await expectAccessible(page);
  await box(page, "power").click();
  await expect(box(page, "power")).not.toBeChecked();

  await expect(lines(page)).toHaveCount(4);
  await expect(connection(page, "Backup to Router")).toHaveCount(0);
  await expect(button(page)).toHaveAccessibleName("Connections, some hidden");

  await popover(page).getByRole("button", { name: "Show all" }).click();
  await expect(lines(page)).toHaveCount(5);
  await expect(box(page, "power")).toBeChecked();
  await expect(button(page)).toHaveAccessibleName("Connections");
});

test("hidden ones are drawn in no layer and make no stand-ins, after a reload too, and only in their model", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server, MODEL);
  await expect(card(page, "Router, outside Server")).toHaveCount(1);
  await expect(card(page, "Laptop, outside Server")).toHaveCount(1);

  await toggle(page, "cabling");
  await expect(card(page, "Router, outside Server")).toHaveCount(0);

  await page.reload();
  await expect(card(page, "Laptop, outside Server")).toHaveCount(1);
  await expect(card(page, "Router, outside Server")).toHaveCount(0);
  await expect(button(page)).toHaveAccessibleName("Connections, some hidden");

  await openRack(page, seed, undefined, [node(ID.laptop, "Laptop", 0, 0), node(ID.router, "Router", 0, 240), typed(ID.router, ID.laptop, "cabling")].map(renamed));
  await expect(lines(page)).toHaveCount(1);
  await page.goto(`/models/${model}`);
  await expect(lines(page)).toHaveCount(4);
});

// Ids are the database's to keep apart, so another model needs its own.
const others = new Map<string, string>();
function renamed(operation: Operation): Operation {
  const own = (id: string) => others.get(id) ?? others.set(id, randomUUID()).get(id)!;
  if (operation.op === "addNode") return { ...operation, node: { ...operation.node, id: own(operation.node.id) } };
  if (operation.op !== "addEdge") return operation;
  const { edge } = operation;
  return { ...operation, edge: { ...edge, id: randomUUID(), sourceId: own(edge.sourceId), targetId: own(edge.targetId) } };
}

test("a type a person named “No type” is not mistaken for having none", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [...RACK, typed(ID.router, ID.laptop, "No type")]);
  await button(page).click();
  await expect(popover(page).getByRole("checkbox")).toHaveCount(2);

  await box(page, "No type").click();

  await expect(lines(page)).toHaveCount(1);
  await expect(connection(page, "Router to Laptop")).toHaveCount(1);
  await box(page, "No type").click();
  await box(page, "“No type” (a type)").click();
  await expect(connection(page, "Router to Laptop")).toHaveCount(0);
});

test("connections drawn as one line count and show only those not hidden", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await expect(combined(page, 3, "Laptop to Rack")).toHaveCount(0);
  await expect(combined(page, 2, "Laptop to Rack")).toHaveCount(1);
  await expect(bothKinds(page)).toHaveCount(1);

  await toggle(page, "cabling");

  await expect(bothKinds(page)).toHaveCount(0);
  await expect(connection(page, "Router to Rack / Switch: uplink")).toHaveCount(1);
  await named(page, "uplink").click();
  await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("uplink");
});

test("a hidden connection is let go of, and Select all leaves it out", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await named(page, "feeds").click();
  await expect(panel(page)).toBeVisible();

  await toggle(page, "power");
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+a");

  // Four cards, and the four lines left, of which two stand for two each.
  await expect(panel(page)).toContainText("4 nodes and 6 connections");
});

test("the keyboard is the popover's while it is open, and the canvas's again after", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await card(page, "Router").click();
  await button(page).focus();
  await page.keyboard.press("Enter");
  await expect(popover(page).getByRole("checkbox").first()).toBeFocused();

  await page.keyboard.press("n");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Space");
  await expect(popover(page).getByRole("checkbox").first()).not.toBeChecked();
  await page.keyboard.press("Escape");

  await expect(popover(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  // Escape closed the list, and left the selection alone.
  await expect(card(page, "Router")).toHaveClass(/selected/);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.keyboard.press("n");
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
});

test("the deletion question says how many of the connections that go are hidden, and after Undo they still are", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await toggle(page, "power");

  await card(page, "Backup").click();
  await page.keyboard.press("Delete");
  const question = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(question).toContainText("2 connections, 1 of them hidden, go with it.");
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "Backup")).toHaveCount(0);
  await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);

  await page.keyboard.press("ControlOrMeta+z");

  // It comes back with its node, hidden as it was. The one of no type that went with it is drawn again.
  await expect(card(page, "Backup")).toHaveCount(1);
  await expect(connection(page, "Rack / Server / Database to Backup: dumps")).toHaveCount(1);
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(0);
  await expect(button(page)).toHaveAccessibleName("Connections, some hidden");

  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(card(page, "Backup")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");

  await expect(connection(page, "Rack / Server / Database to Backup: dumps")).toHaveCount(1);
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(0);
  await expect(button(page)).toHaveAccessibleName("Connections, some hidden");
});

test("a duplicate's copies of hidden connections are hidden too", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await toggle(page, "cabling");
  await card(page, "Router").click();
  await card(page, "Laptop").click({ modifiers: ["Shift"] });

  await page.keyboard.press("ControlOrMeta+d");

  await expect(page.locator(".react-flow__node")).toHaveCount(6);
  await expect.poll(async () => (await seed.read(model)).edges.filter(({ type }) => type === "cabling").length).toBe(3);
  await expect(panel(page)).toContainText("2 nodes");
  await expect(panel(page)).not.toContainText("connection");
  await expect(button(page)).toHaveAccessibleName("Connections, some hidden");
  await expect(connection(page, "Router to Laptop: patch")).toHaveCount(0);
  await button(page).click();
  await expect(box(page, "cabling")).toHaveAccessibleDescription("3 connections");
  await expect(box(page, "cabling")).not.toBeChecked();
});

test("undoing the deletion of one connection shows its type again", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [...MODEL, typed(ID.backup, ID.laptop, "power", "spare")]);
  await named(page, "feeds").click();
  await page.keyboard.press("Delete");
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(0);
  await toggle(page, "power");

  await page.keyboard.press("ControlOrMeta+z");

  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(1);
  await expect(connection(page, "Backup to Laptop: spare")).toHaveCount(1);
  await expect(button(page)).toHaveAccessibleName("Connections");
});

test("undoing a change of type shows the type it had", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await named(page, "patch").click();
  const type = panel(page).getByRole("combobox", { name: "Type" });
  await type.fill("copper");
  await type.press("Enter");
  // The list of types is still open, and everything else is out of reach behind it.
  await type.press("Escape");
  await toggle(page, "cabling");
  await expect(bothKinds(page)).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+z");

  await expect(bothKinds(page)).toHaveCount(1);
  await expect(button(page)).toHaveAccessibleName("Connections");
});

test("making one of a hidden type shows that type again, as does changing the selected one to it", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await toggle(page, "No type");
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(1);

  await card(page, "Laptop").click();
  await page.keyboard.press("c");
  await page.getByRole("combobox").fill("backup");
  await page.keyboard.press("Enter");

  await expect(connection(page, "Laptop to Backup")).toHaveCount(1);
  await expect(connection(page, "Rack / Server / Database to Backup: dumps")).toHaveCount(1);
  await expect(button(page)).toHaveAccessibleName("Connections");

  await toggle(page, "cabling");
  await named(page, "feeds").click();
  const type = panel(page).getByRole("combobox", { name: "Type" });
  await type.fill("cabling");
  await type.press("Enter");

  await expect(connection(page, "Router to Laptop: patch")).toHaveCount(1);
  await expect(connection(page, "Backup to Router: feeds")).toHaveClass(/selected/);
  await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("feeds");
});

test("undo and redo show what they bring back or change", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await named(page, "feeds").click();
  const name = panel(page).getByRole("textbox", { name: "Name" });
  await name.fill("mains");
  await name.press("Enter");
  await toggle(page, "power");
  await expect(connection(page, "Backup to Router: mains")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(1);

  await toggle(page, "power");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(connection(page, "Backup to Router: mains")).toHaveCount(1);
});

test("undoing the making of one that has since been hidden says so, with nowhere to go", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await card(page, "Laptop").click();
  await page.keyboard.press("c");
  await page.getByRole("combobox").fill("backup");
  await page.keyboard.press("Enter");
  await expect(connection(page, "Laptop to Backup")).toHaveCount(1);
  await toggle(page, "No type");

  await page.keyboard.press("ControlOrMeta+z");

  await expect(page.getByText("Undone: Connect Laptop to Backup", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Go there" })).toHaveCount(0);
});

test("changes made elsewhere leave the choice as it is", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await toggle(page, "power");

  await seed.change(model, [typed(ID.laptop, ID.backup, "power", "charges")]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await button(page).click();
  await expect(box(page, "power")).toHaveAccessibleDescription("2 connections");
  await expect(box(page, "power")).not.toBeChecked();
  await expect(connection(page, "Laptop to Backup: charges")).toHaveCount(0);
});

for (const [where, layer] of [["on screen", undefined], ["in another layer", ID.server]] as const) {
  test(`a hidden connection chosen in search, ${where}, is shown, selected and has the keyboard`, async ({ page, seed }) => {
    await openRack(page, seed, layer, MODEL);
    await toggle(page, "power");

    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("feeds");
    await page.keyboard.press("Enter");

    const line = connection(page, "Backup to Router: feeds");
    await expect(line).toHaveClass(/selected/);
    await expect(line).toBeFocused();
    await expect(button(page)).toHaveAccessibleName("Connections");
  });
}

test("the panel's list of connections counts hidden ones, and going to one shows it", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await toggle(page, "power");
  await card(page, "Backup").click();
  const listed = panel(page).getByRole("list", { name: "Connections" }).getByRole("button");
  await expect(listed).toHaveCount(2);

  await listed.filter({ hasText: "feeds" }).click();

  await expect(card(page, "Router")).toHaveClass(/selected/);
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(1);
});

test("“Go there” to a connection hidden since shows it", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, MODEL);
  // Between two stand-ins, neither of which is of this layer: it is made out of view.
  await card(page, "Backup, outside Server").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Connect to…" }).click();
  await page.getByRole("combobox").fill("laptop");
  await page.keyboard.press("Enter");
  const offer = page.getByRole("button", { name: "Go there" });
  await expect(offer).toBeVisible();
  await toggle(page, "No type");

  await offer.click();

  await expect(connection(page, "Backup to Laptop")).toHaveClass(/selected/);
  await expect(button(page)).toHaveAccessibleName("Connections");
});

test("a type no connection has any more is forgotten, and bad data in storage is ignored", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await toggle(page, "power", "cabling");
  const stored = () => page.evaluate((model) => localStorage.getItem(`strata:hidden-types:${model}`), model);
  expect(JSON.parse((await stored())!)).toEqual(["power", "cabling"]);

  const power = (await seed.read(model)).edges.find(({ type }) => type === "power")!;
  await seed.change(model, [{ op: "removeEdge", id: power.id }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  // Nothing of it to hide or to show now, but it is kept while the model can still be given it back by Undo.
  await button(page).click();
  await expect(popover(page).getByRole("checkbox")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect.poll(stored).toBe(JSON.stringify(["cabling"]));

  await page.evaluate((model) => localStorage.setItem(`strata:hidden-types:${model}`, "{nonsense"), model);
  await page.reload();
  await expect(lines(page)).toHaveCount(4);
  await expect(button(page)).toHaveAccessibleName("Connections");
});

test("a model without connections says so", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [node(ID.laptop, "Laptop", 0, 0)]);
  await button(page).click();
  await expect(popover(page)).toContainText("There are no connections yet.");
  await expect(popover(page).getByRole("button", { name: "Show all" })).toHaveCount(0);
});

/** A model with this many types of connection, far more than the list has room for. */
const manyTypes = (count: number): Operation[] => [
  node(ID.laptop, "Laptop", 0, 0),
  node(ID.router, "Router", 0, 240),
  ...Array.from({ length: count }, (_, n) => typed(ID.router, ID.laptop, `type ${n + 1}`)),
];

/** How far the page has scrolled and could, and where its toolbar is. */
const pageAt = (page: Page) =>
  page.evaluate(() => ({
    scrolled: window.scrollY,
    height: document.scrollingElement!.scrollHeight,
    toolbar: Math.round(document.querySelector('[aria-label="Editing"]')!.getBoundingClientRect().top),
  }));

const list = (page: Page) => popover(page).getByRole("list", { name: "Types shown" });
const scrolledToItsEnd = (page: Page) =>
  list(page).evaluate((it) => it.scrollTop + it.clientHeight >= it.scrollHeight - 1);

test("a long list of types scrolls by itself, and the page neither grows nor moves", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRack(page, seed, undefined, manyTypes(60));
  const before = await pageAt(page);

  await button(page).click();
  await expect(box(page, "type 60")).toBeAttached();
  expect(await pageAt(page)).toEqual(before);

  await list(page).hover();
  for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, 2000);
  await expect.poll(() => scrolledToItsEnd(page)).toBe(true);
  await page.mouse.wheel(0, 2000);

  await expect(box(page, "type 9")).toBeInViewport();
  expect(await pageAt(page)).toEqual(before);
});

test.describe("by touch", () => {
  test.use({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });

  test("a swipe past the end of the list of types moves nothing else", async ({ page, seed }) => {
    await openRack(page, seed, undefined, manyTypes(18));
    const before = await pageAt(page);
    await button(page).tap();
    await expect(box(page, "type 18")).toBeAttached();
    // Open, the list has made the page no longer: what would let a swipe move it.
    expect(await pageAt(page)).toEqual(before);
    const { x, y, width, height } = (await list(page).boundingBox())!;
    const touch = await finger(page);
    const from = { x: x + width / 2, y: y + height - 20 };
    const to = { x: from.x, y: y + 20 };
    // A finger going up the list, and then whatever that moved is drawn. Real touches: the gestures the browser can be
    // told to make up scroll nothing at all on Linux.
    const swipe = async () => {
      await touch.down(from);
      await touch.move(from, to);
      await touch.up();
      await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    };

    // How far one swipe carries is the browser's affair.
    await expect.poll(async () => (await swipe(), scrolledToItsEnd(page))).toBe(true);
    // Only a swipe that starts at the end can hand the scroll on to the page. Looked at after each: once the page has
    // moved, the next one lands beside the list and closes it, which puts the page back.
    for (let past = 0; past < 2; past += 1) {
      await swipe();
      expect(await pageAt(page)).toEqual(before);
    }
    // Equally used, the types are in the order of their names, character by character: "type 9" is the last.
    await expect(box(page, "type 9")).toBeInViewport();
  });
});

test("two tabs of one model each keep their own view, and neither undoes what the other has stored", async ({ page, context, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  const other = await context.newPage();
  await other.goto(`/models/${model}`);
  await expect(lines(other)).toHaveCount(5);
  const stored = async () => (JSON.parse((await page.evaluate((key) => localStorage.getItem(key), `strata:hidden-types:${model}`)) ?? "[]") as string[]).sort();

  await toggle(page, "power");
  await toggle(other, "cabling");

  expect(await stored()).toEqual(["cabling", "power"]);
  // Open tabs do not follow one another.
  await expect(connection(page, "Router to Laptop: patch")).toHaveCount(1);
  await expect(connection(other, "Backup to Router: feeds")).toHaveCount(1);

  // Showing one in a tab takes that one from storage, and no other.
  await toggle(page, "power");
  expect(await stored()).toEqual(["cabling"]);

  await page.reload();
  await expect(connection(page, "Backup to Router: feeds")).toHaveCount(1);
  await expect(connection(page, "Router to Laptop: patch")).toHaveCount(0);
  await other.close();
});

test("types that differ only by spaces at their ends are told apart", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [...RACK, typed(ID.router, ID.laptop, "power"), typed(ID.router, ID.backup, " power"), typed(ID.backup, ID.router, "power "), typed(ID.laptop, ID.backup, " No type ")]);
  await button(page).click();

  const names = await popover(page).locator("li label").allInnerTexts();

  expect(names).toEqual(expect.arrayContaining(["power", "“ power”", "“power ”", "“ No type ” (a type)", "No type"]));
});

test("the choice is kept while its model is in the trash, and is there once it is restored", async ({ page, seed, problems }) => {
  problems.allow(/status of 404/);
  const model = await openRack(page, seed, undefined, MODEL);
  await toggle(page, "power");

  await seed.trash(model);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("link", { name: "Open the trash" }).click();
  await page.getByRole("button", { name: /^Restore/ }).click();
  await expect.poll(async () => (await seed.models()).length).toBe(1);
  await page.goto(`/models/${model}`);

  await expect(lines(page)).toHaveCount(4);
  await expect(button(page)).toHaveAccessibleName("Connections, some hidden");
});

for (const width of [390, 360]) {
  test(`at ${width} px, the ring of a focused toolbar button keeps off the bar's border`, async ({ page, seed }) => {
    await page.setViewportSize({ width, height: 700 });
    await openRack(page, seed, undefined, MODEL);
    await page.getByRole("button", { name: "Add node" }).focus();
    const buttons = await page.getByRole("group", { name: "Editing" }).getByRole("button").count();

    for (let at = 0; at < buttons; at += 1) {
      const over = await page.evaluate(() => {
        const button = document.activeElement!;
        const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(button);
        const ring = outlineStyle === "none" ? Number.NaN : parseFloat(outlineWidth) + parseFloat(outlineOffset);
        const bar = button.closest('[role="group"]')!.parentElement!.getBoundingClientRect();
        // How far the ring reaches into the border, which is the bar's last pixel.
        return button.getBoundingClientRect().bottom + ring - (bar.bottom - 1);
      });
      expect(over, `button ${at + 1}`).toBeLessThanOrEqual(0);
      await page.keyboard.press("Tab");
    }
    expect((await page.locator(".react-flow").boundingBox())!.y).toBeLessThanOrEqual(80);
  });
}
