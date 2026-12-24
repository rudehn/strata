import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import { card, cards, connection, edge, ID, node, openRack, RACK } from "./rack.ts";
import type { Seeding } from "./rack.ts";

const picker = (page: Page, title: "Connect to…" | "Move into…") => page.getByRole("dialog", { name: title });
const options = (page: Page) => page.getByRole("option");
const selected = (page: Page) => page.locator(".react-flow__node.selected");
const panel = (page: Page) => page.getByRole("complementary");
const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });
const goThere = (page: Page) => page.getByRole("button", { name: "Go there" });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const layer = (model: string, id?: string) => new RegExp(`/models/${model}${id ? `/${id}` : ""}$`);

const nodeIn = async (seed: Seeding, model: string, id: string) => (await seed.read(model)).nodes.find((node) => node.id === id)!;
const named = async (seed: Seeding, model: string, name: string) => (await seed.read(model)).nodes.filter((node) => node.name === name);

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

/** That no two cards on screen lie on each other. */
async function expectCardsApart(page: Page): Promise<void> {
  const boxes = await Promise.all((await cards(page).all()).map(box));
  for (const [index, one] of boxes.entries()) {
    for (const other of boxes.slice(index + 1)) {
      const apart =
        one.x + one.width <= other.x || other.x + other.width <= one.x || one.y + one.height <= other.y || other.y + other.height <= one.y;
      expect(apart).toBe(true);
    }
  }
}

test.describe("connecting across layers", () => {
  test("offers every node with where it is, and draws the connection to a stand-in", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    await card(page, "Web app").click();
    await page.keyboard.press("c");

    const list = picker(page, "Connect to…");
    await expect(options(page)).toHaveCount(8);
    await expect(list.getByRole("option", { name: "Switch in Rack" })).toBeVisible();
    await list.getByRole("combobox").fill("rou");
    await expect(options(page)).toHaveText([/Router/]);
    await page.keyboard.press("Enter");

    await expect(connection(page, "Web app to Router")).toBeAttached();
    await expect(card(page, "Router, outside Server")).toBeVisible();
    // What was made is selected, to be named.
    await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
    await expect(goThere(page)).toHaveCount(0);
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
  });

  test("tells nodes of one name apart by the way to them", async ({ page, seed }) => {
    const twin = (parent: string | null) => node(randomUUID(), "Disk", 0, 400, parent);
    await openRack(page, seed, undefined, [...RACK, twin(null), twin(ID.rack), twin(ID.server)]);
    await card(page, "Router").click();
    await page.keyboard.press("c");
    await page.getByRole("combobox").fill("disk");

    await expect(options(page)).toHaveText(["Diskat the top", "Diskin Rack", "Diskin Rack / Server"].map((text) => new RegExp(text.replace("Disk", "Disk\\s*"))));
  });

  test("lists at most 50, and says how many more there are", async ({ page, seed }) => {
    const many = Array.from({ length: 60 }, (_, n) => node(randomUUID(), `Printer ${n + 1}`, (n % 10) * 208, Math.floor(n / 10) * 88));
    await openRack(page, seed, undefined, many);
    await card(page, "Printer 1").click();
    await page.keyboard.press("c");

    await expect(options(page)).toHaveCount(50);
    await expect(picker(page, "Connect to…")).toContainText("50 listed, 10 more.");
    await page.getByRole("combobox").fill("printer 6");
    await expect(options(page)).toHaveCount(2);
    await page.getByRole("combobox").fill("nothing");
    await expect(picker(page, "Connect to…")).toContainText("No node matches.");
  });

  for (const how of ["to a node outside", "to something inside itself"]) {
    test(`says where it is when a connection ${how} cannot be shown here`, async ({ page, seed }) => {
      const inner = how === "to something inside itself";
      const model = await openRack(page, seed, inner ? undefined : ID.server);
      const from = inner ? card(page, "Rack, 2 inside") : card(page, "Laptop, outside Server");
      await from.click({ button: "right" });
      await item(page, "Connect to…").click();
      await page.getByRole("combobox").fill(inner ? "web" : "router");
      await page.keyboard.press("Enter");

      const said = inner ? "Connected Rack to Web app" : "Connected Laptop to Router";
      await expect(page.getByText(said)).toBeVisible();
      await expect(page.getByText(inner ? /Web app is in Rack \/ Server/ : /Router is at the top/)).toBeVisible();
      await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
      await goThere(page).click();

      await expect(page).toHaveURL(layer(model, inner ? ID.server : undefined));
      await expect(connection(page, inner ? "Rack to Web app" : "Laptop to Router")).toHaveClass(/selected/);
      await expect(page.getByText(said)).toHaveCount(0);
    });
  }
});

test.describe("moving", () => {
  test("M offers the places a node can go, moves it, and says where it went", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click();
    await page.keyboard.press("m");

    const list = picker(page, "Move into…");
    await expect(list).toBeVisible();
    // Not the top, where it is, nor itself.
    await expect(options(page)).toHaveText([/Backup/, /Database/, /Laptop/, /Rack/, /Server/, /Switch/, /Web app/]);
    await list.getByRole("combobox").fill("rack");
    await page.keyboard.press("Enter");

    await expect(list).toHaveCount(0);
    await expect(card(page, "Router")).toHaveCount(0);
    await expect(card(page, "Rack, 3 inside")).toBeVisible();
    await expect(selected(page)).toHaveCount(0);
    await expect(page.locator(".react-flow__node:focus")).toHaveCount(1);
    await expect(page.getByText("Moved Router into Rack")).toBeVisible();
    await expect.poll(async () => (await nodeIn(seed, model, ID.router)).parentId).toBe(ID.rack);
    expect((await seed.read(model)).edges).toHaveLength(5);

    await goThere(page).click();
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(card(page, "Router")).toHaveClass(/selected/);
    await expect(card(page, "Router")).toBeFocused();
    await expectCardsApart(page);
    await expect(connection(page, "Router to Switch: uplink")).toBeAttached();

    await page.keyboard.press("ControlOrMeta+z");
    await expect(card(page, "Router, outside Rack")).toBeVisible();
    await expect.poll(async () => (await nodeIn(seed, model, ID.router))).toMatchObject({ parentId: null, x: 0, y: 240 });
  });

  test("a node is not offered itself, what is inside it, or where it is", async ({ page, seed }) => {
    await openRack(page, seed, ID.rack);
    await card(page, "Server, 2 inside").click();
    await page.keyboard.press("m");

    await expect(options(page)).toHaveText([/Top of the model/, /Backup/, /Laptop/, /Router/, /Switch/]);
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(card(page, "Server, 2 inside")).toBeFocused();
    await expect(card(page, "Server, 2 inside")).toHaveClass(/selected/);
  });

  test("several move together, keeping their arrangement, into free space", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Laptop").click();
    await card(page, "Router").click({ modifiers: ["Shift"] });
    await panel(page).getByRole("button", { name: "Move into…" }).click();
    await page.getByRole("option", { name: /^Rack/ }).click();

    await expect(page.getByText("Moved 2 nodes into Rack")).toBeVisible();
    await expect.poll(async () => (await nodeIn(seed, model, ID.router)).parentId).toBe(ID.rack);
    const [laptop, router] = [await nodeIn(seed, model, ID.laptop), await nodeIn(seed, model, ID.router)];
    expect([router.x! - laptop.x!, router.y! - laptop.y!]).toEqual([0, 240]);
    await goThere(page).click();
    await expect(selected(page)).toHaveCount(2);
    await expectCardsApart(page);
    await expect(card(page, "Laptop")).toBeInViewport();
    await expect(card(page, "Router")).toBeInViewport();
  });

  test("Move out puts them one layer up, and is not offered at the top", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click({ button: "right" });
    await expect(item(page, "Move into…")).toBeVisible();
    await expect(item(page, "Move out")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel(page).getByRole("button", { name: "Move out" })).toHaveCount(0);

    await card(page, "Rack, 2 inside").dblclick();
    await card(page, "Switch").click({ button: "right" });
    await item(page, "Move out").click();

    await expect(card(page, "Switch, outside Rack")).toHaveCount(0);
    await expect(page.getByText("Moved Switch to the top")).toBeVisible();
    await expect.poll(async () => (await nodeIn(seed, model, ID.switch)).parentId).toBeNull();
    await expect(card(page, "Server, 2 inside")).toBeFocused();

    await card(page, "Server, 2 inside").click();
    await panel(page).getByRole("button", { name: "Move out" }).click();
    await expect(page.getByText("Moved Server to the top")).toBeVisible();
    // Nothing is left in the Rack to take the keyboard.
    await expect(page.locator("[data-canvas]")).toBeFocused();
    await expect(page.getByText("Moved Switch to the top")).toHaveCount(0);
    await goThere(page).click();
    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Server, 2 inside")).toHaveClass(/selected/);
    await expectCardsApart(page);
  });

  test("the message goes once something else is done", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    await page.keyboard.press("m");
    await page.getByRole("option", { name: /^Rack/ }).click();
    await expect(goThere(page)).toBeVisible();

    await page.keyboard.press("ControlOrMeta+z");

    await expect(card(page, "Router")).toBeVisible();
    await expect(goThere(page)).toHaveCount(0);
  });

  test("an undo after another tab put something in the node takes it along", async ({ page, seed, problems }) => {
    // The undo finds the model changed, and is planned again.
    problems.allow(/409/);
    const model = await openRack(page, seed);
    await card(page, "Router").click();
    await page.keyboard.press("m");
    await page.getByRole("option", { name: /^Rack/ }).click();
    await expect.poll(async () => (await nodeIn(seed, model, ID.router)).parentId).toBe(ID.rack);

    await seed.change(model, [node(randomUUID(), "Port", 0, 0, ID.router)]);
    await page.keyboard.press("ControlOrMeta+z");

    await expect.poll(async () => (await nodeIn(seed, model, ID.router)).parentId).toBeNull();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(card(page, "Router, 1 inside")).toBeVisible();
  });

  test("M and Cmd+D do nothing while a stand-in has the keyboard", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    await card(page, "Web app").click();
    await card(page, "Backup, outside Server").focus();

    await page.keyboard.press("m");
    await page.keyboard.press("ControlOrMeta+d");

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(cards(page)).toHaveCount(4);
    expect((await seed.read(model)).revision).toBe(1);
  });

  const taken = [
    ["m", "another tab deletes the layer"],
    ["m", "the browser goes back"],
    ["c", "another tab deletes the layer"],
    ["c", "the browser goes back"],
    ["ControlOrMeta+k", "another tab deletes the layer"],
    ["ControlOrMeta+k", "the browser goes back"],
  ];
  for (const [key, how] of taken) {
    test(`what is typed in the picker of ${key} means nothing once ${how}`, async ({ page, seed }) => {
      const model = await openRack(page, seed, ID.rack);
      await card(page, "Server, 2 inside").dblclick();
      await card(page, "Web app").click();
      await page.keyboard.press(key!);
      await page.getByRole("combobox").fill("Sw");

      if (how === "the browser goes back") await page.goBack();
      else {
        await seed.change(model, [{ op: "removeNode", id: ID.server }]);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      }
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(heading(page)).toHaveText("Rack");
      const { revision } = await seed.read(model);
      await page.keyboard.type("ncm");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Delete");

      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(nameField(page)).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
      expect((await seed.read(model)).revision).toBe(revision);
    });
  }
});

/** Whether the app kept the last key from the browser, which would otherwise offer to bookmark the page. */
async function watchKeys(page: Page): Promise<() => Promise<boolean | undefined>> {
  await page.evaluate(() => {
    window.addEventListener("keydown", (event) => {
      if (event.key.toLowerCase() === "d") (window as { kept?: boolean }).kept = event.defaultPrevented;
    });
  });
  return () => page.evaluate(() => (window as { kept?: boolean }).kept);
}

test.describe("duplicating", () => {
  for (const key of ["Meta+d", "Control+d"]) {
    test(`${key} copies a node with what is inside it, selects the copy and gives it the keyboard`, async ({ page, seed }) => {
      const model = await openRack(page, seed);
      await card(page, "Rack, 2 inside").click();
      const kept = await watchKeys(page);

      await page.keyboard.press(key);

      expect(await kept()).toBe(true);
      await expect(cards(page)).toHaveCount(5);
      const racks = page.getByRole("group", { name: "Rack, 2 inside", exact: true });
      await expect(racks).toHaveCount(2);
      await expect(selected(page)).toHaveCount(1);
      await expect(page.locator(".react-flow__node.selected:focus")).toHaveCount(1);
      await expect(nameField(page)).toHaveCount(0);
      await expectCardsApart(page);
      await expect.poll(async () => (await seed.read(model)).nodes.length).toBe(13);
      expect((await seed.read(model)).edges).toHaveLength(6);
      // The keyboard is with the copy, which Enter renames.
      await page.keyboard.press("Enter");
      await nameField(page).fill("Spare");
      await nameField(page).press("Enter");
      await expect.poll(async () => (await named(seed, model, "Rack")).map(({ id }) => id)).toEqual([ID.rack]);
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(cards(page)).toHaveCount(4);
    });
  }

  test("a copy can be renamed at once, keeping the keyboard", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click();

    await page.keyboard.press("ControlOrMeta+d");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Spare");
    await page.keyboard.press("Enter");

    await expect.poll(async () => (await named(seed, model, "Spare")).length).toBe(1);
    await expect(card(page, "Spare")).toBeFocused();
    expect(await named(seed, model, "Router")).toHaveLength(1);
  });

  test("several are copied with the connections between them, from the menu", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    await page.keyboard.press("ControlOrMeta+a");
    await card(page, "Web app").click({ button: "right" });
    await item(page, "Duplicate").click();

    await expect(page.locator(".react-flow__node:not(.react-flow__node-standIn)")).toHaveCount(4);
    await expect(selected(page)).toHaveCount(2);
    await expect(connection(page, "Web app to Database: reads")).toHaveCount(2);
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
    await expectCardsApart(page);
    for (const copy of await selected(page).all()) await expect(copy).toBeInViewport();
    await expect(page.locator(".react-flow__node.selected:focus")).toHaveCount(1);
  });

  test("from the panel, for one node and for several", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    await panel(page).getByRole("button", { name: "Duplicate" }).click();
    await expect(page.getByRole("group", { name: "Router", exact: true })).toHaveCount(2);
    await expect(page.locator(".react-flow__node.selected:focus")).toHaveCount(1);

    await card(page, "Laptop").click();
    // Not the Backup, which the panel has left beyond the canvas's edge.
    await card(page, "Rack, 2 inside").click({ modifiers: ["Shift"] });
    await panel(page).getByRole("button", { name: "Duplicate" }).click();
    await expect(cards(page)).toHaveCount(7);
    await expect(selected(page)).toHaveCount(2);
    await expectCardsApart(page);
  });

  test("copies that land out of view are brought into it", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    const { x, y } = await box(page.locator(".react-flow"));
    await page.mouse.move(x + 40, y + 500);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 500 - 900, { steps: 5 });
    await page.mouse.up();
    await expect(card(page, "Router")).not.toBeInViewport();
    await card(page, "Router").focus();

    await page.keyboard.press("ControlOrMeta+d");

    await expect(selected(page)).toBeInViewport();
  });

  test("Cmd+D is kept from the browser in the panel, and does nothing in a field", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click();
    await expect(panel(page)).toBeVisible();
    const kept = await watchKeys(page);

    await panel(page).getByRole("textbox", { name: "Name" }).click();
    await page.keyboard.press("ControlOrMeta+d");
    expect(await kept()).toBe(true);
    await expect(cards(page)).toHaveCount(4);
    await expect(panel(page).getByRole("textbox", { name: "Name" })).toBeFocused();
    expect((await seed.read(model)).revision).toBe(1);

    await panel(page).getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("ControlOrMeta+d");
    expect(await kept()).toBe(true);
    await expect(cards(page)).toHaveCount(5);
  });
});

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["Pixel 7"];

test.describe("by touch", () => {
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  /** A finger held on the middle of something until its menu shows. */
  async function hold(target: Locator): Promise<void> {
    const page = target.page();
    const { x, y, width, height } = await box(target);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    await expect(page.getByRole("menu")).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  test("a long press leads to duplicating and moving", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await zoomToFit(page);

    await hold(card(page, "Router"));
    await item(page, "Duplicate").tap();
    await expect(page.getByRole("group", { name: "Router", exact: true })).toHaveCount(2);
    await expect.poll(async () => (await seed.read(model)).nodes.length).toBe(9);
    // The copy's panel has opened and settled, which moves the cards.
    await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("Router");
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));

    await hold(card(page, "Laptop"));
    await item(page, "Move into…").tap();
    const list = picker(page, "Move into…");
    await expect(list).toBeVisible();
    await expectAccessible(page);
    await list.getByRole("option", { name: /^Rack/ }).tap();

    await expect(page.getByText("Moved Laptop into Rack")).toBeVisible();
    await goThere(page).tap();
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(card(page, "Laptop")).toBeInViewport();

    await hold(card(page, "Laptop"));
    await item(page, "Move out").tap();
    await expect.poll(async () => (await nodeIn(seed, model, ID.laptop)).parentId).toBeNull();
  });
});

test("says nothing of a connection that shows as part of a combined one", async ({ page, seed }) => {
  await openRack(page, seed);
  await card(page, "Router").click();
  await page.keyboard.press("c");
  await page.getByRole("option", { name: /^Database/ }).click();

  await expect(page.getByRole("group", { name: "2 connections from Router to Rack", exact: true })).toBeVisible();
  await expect(goThere(page)).toHaveCount(0);
});

test("an undo of a move is refused when the node has since been put elsewhere in there", async ({ page, seed, problems }) => {
  // The undo finds the model changed, and is planned again.
  problems.allow(/409/);
  const model = await openRack(page, seed);
  await card(page, "Router").click();
  await page.keyboard.press("m");
  await page.getByRole("option", { name: /^Backup/ }).click();
  await expect.poll(async () => (await nodeIn(seed, model, ID.router)).parentId).toBe(ID.backup);

  // Where the Rack is at the top.
  await seed.change(model, [{ op: "updateNode", id: ID.router, set: { x: 400, y: 120 } }]);
  await page.keyboard.press("ControlOrMeta+z");

  await expect(page.getByText("Nothing was undone, because newer changes are in the way.")).toBeVisible();
  expect(await nodeIn(seed, model, ID.router)).toMatchObject({ parentId: ID.backup, x: 400, y: 120 });
});

test.describe("more than can be saved at once", () => {
  /** A node with this many inside it, seeded in as many batches as the server takes it in. */
  async function crowded(seed: Seeding, inside: number, fields: (n: number) => object, joined = false) {
    const { id: model } = await seed.model("Home");
    const holder = randomUUID();
    await seed.change(model, [node(holder, "Depot", 0, 0), node(randomUUID(), "Router", 400, 0)]);
    const ids = Array.from({ length: inside }, () => randomUUID());
    for (let from = 0; from < inside; from += 600) {
      await seed.change(
        model,
        ids.slice(from, from + 600).map((id, n) => ({
          op: "addNode" as const,
          node: { id, parentId: holder, type: "", name: "Box", description: "", properties: {}, x: 0, y: 0, width: 184, height: 64, ...fields(n) },
        })),
      );
    }
    for (let from = 0; joined && from < inside; from += 20_000) {
      await seed.change(model, ids.slice(from, from + 20_000).map((id) => edge(id, id)));
    }
    return model;
  }

  test("a deletion that could not be undone is refused, and what else was done is kept", async ({ page, seed }) => {
    test.setTimeout(120_000);
    const model = await crowded(seed, 26_000, () => ({}), true);
    await page.goto(`/models/${model}`);
    await zoomToFit(page);

    // On its name: a count this long puts the button that opens it as far as the middle of the card.
    await card(page, "Depot, 26000 inside").click({ position: { x: 20, y: 10 } });
    await page.keyboard.press("Delete");
    await page.getByRole("dialog", { name: /^Delete/ }).getByRole("button", { name: "Delete" }).click();

    await expect(
      page.getByText("That is too much to delete at once, because it could not be undone. Delete it in parts."),
    ).toBeVisible();
    await expect(card(page, "Depot, 26000 inside")).toBeVisible();
    await card(page, "Router").click();
    await page.keyboard.press("Enter");
    await nameField(page).fill("Modem");
    await nameField(page).press("Enter");
    // The next thing tried makes the refusal old news, well before it would have gone by itself.
    await expect(page.getByText("That is too much to delete at once")).toHaveCount(0, { timeout: 1000 });
    await expect.poll(async () => (await named(seed, model, "Modem")).length).toBe(1);
  });

  test("an undo found too large once others have filled the node is not said to be done", async ({ page, seed, context, problems }) => {
    problems.allow(/ERR_INTERNET_DISCONNECTED|409/);
    test.setTimeout(120_000);
    const { id: model } = await seed.model("Home");
    const [depot, router] = [randomUUID(), randomUUID()];
    await seed.change(model, [node(depot, "Depot", 0, 0), node(router, "Router", 400, 0)]);
    await page.goto(`/models/${model}`);
    await card(page, "Depot").click();

    await context.setOffline(true);
    // Unseen here, the node is filled with more than one request could bring back. Large boxes rather than many: the
    // server can take minutes to delete tens of thousands.
    const long = { kind: "text" as const, value: "x".repeat(10_000) };
    const box = (): Operation => ({
      op: "addNode",
      node: { id: randomUUID(), parentId: depot, type: "", name: "Box", description: "", properties: { a: long, b: long, c: long, d: long }, x: 0, y: 0, width: 184, height: 64 },
    });
    for (const count of [450, 450]) await seed.change(model, Array.from({ length: count }, box));
    await page.keyboard.press("Delete");
    await expect(card(page, "Depot")).toHaveCount(0);
    // Looked at from elsewhere, so that the undo has to say what it did.
    await card(page, "Router").dblclick();
    await expect(card(page, "Router")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    const undone = page.getByText("Undone: Delete Depot");
    await expect(undone).toBeVisible();
    await context.setOffline(false);

    // The server has 900 large boxes to weigh first, which on a busy machine takes longer than the usual wait.
    await expect(page.getByText("That is too much to undo at once. Nothing was changed.")).toBeVisible({ timeout: 60_000 });
    // Well before it would have gone by itself.
    await expect(undone).toHaveCount(0, { timeout: 1000 });
  });

  test("a copy too large to send is refused before it shows", async ({ page, seed }) => {
    test.setTimeout(120_000);
    const long = { kind: "text" as const, value: "x".repeat(10_000) };
    const model = await crowded(seed, 900, () => ({ properties: { a: long, b: long, c: long, d: long } }));
    await page.goto(`/models/${model}`);

    await card(page, "Depot, 900 inside").click();
    await page.keyboard.press("ControlOrMeta+d");

    await expect(page.getByText("That is too much to change at once. Nothing was changed.")).toBeVisible();
    await expect(cards(page)).toHaveCount(2);
  });
});

test("Enter takes nothing once the highlighted node has been deleted elsewhere", async ({ page, seed }) => {
  const disks = [1, 2, 3].map(() => randomUUID());
  const model = await openRack(page, seed, undefined, [...RACK, ...disks.map((id, n) => node(id, `Disk ${n + 1}`, n * 240, 400))]);
  for (const key of ["m", "c"]) {
    await card(page, "Router").click();
    await page.keyboard.press(key);
    await page.getByRole("combobox").fill("disk");
    await page.keyboard.press("ArrowDown");
    const second = page.getByRole("option", { name: /^Disk 2/ });
    await expect(second).toHaveAttribute("data-highlighted");
    const { revision } = await seed.read(model);

    await seed.change(model, [{ op: "removeNode", id: disks[1]! }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(second).toHaveCount(0);

    await expect(page.locator("[role=option][data-highlighted]")).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect((await seed.read(model)).revision).toBe(revision + 1);
    // Chosen again, by an arrow.
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("[role=option][data-highlighted]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await seed.change(model, [node(disks[1]!, "Disk 2", 240, 400)]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(card(page, "Disk 2")).toBeVisible();
  }
});

test("tells apart the nodes that would otherwise be listed alike", async ({ page, seed }) => {
  const twins = [1, 2].map(() => randomUUID());
  await openRack(page, seed, undefined, [...RACK, node(twins[0]!, "Disk", 0, 400), node(twins[1]!, "Disk", 240, 400), node(randomUUID(), "Platter", 0, 0, twins[1])]);
  await page.getByRole("group", { name: "Disk", exact: true }).click();
  await page.keyboard.press("c");
  await page.getByRole("combobox").fill("disk");

  // Read out with the rest of the row.
  await expect(page.getByRole("option", { name: "Disk at the top this node" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Disk at the top", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("group", { name: "Disk", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.getByRole("group", { name: "Disk", exact: true })).toHaveCount(2);
  await page.getByRole("group", { name: "Laptop", exact: true }).click();
  await page.keyboard.press("m");
  await page.getByRole("combobox").fill("disk");

  // The three, and the Platter in one of them.
  await expect(page.getByRole("option")).toHaveCount(4);
  for (const mark of ["upper of 2", "lower of 2", "1 inside"]) {
    await expect(page.getByRole("option", { name: `Disk at the top ${mark}` })).toBeVisible();
  }
});
