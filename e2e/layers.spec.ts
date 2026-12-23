import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, cards, combined, connection, edge, ID, node, openRack, RACK } from "./rack.ts";

const question = (page: Page) => page.getByRole("dialog", { name: /^Delete .*\?$/ });
const selected = (page: Page) => page.locator(".react-flow__node.selected");

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("It is not on screen.");
  return bounds;
}

async function middle(locator: Locator) {
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

/** Clicks a connection a third of the way along it, clear of its name. */
async function clickLine(line: Locator): Promise<void> {
  const { x, y } = await line.locator(".react-flow__edge-path").evaluate((path: SVGPathElement) => {
    const point = path.getPointAtLength(path.getTotalLength() * 0.3).matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await line.page().mouse.click(x, y);
}

test.describe("what a layer shows", () => {
  test("the top shows what is in each node only as a count, and draws deeper connections to it", async ({ page, seed }) => {
    await openRack(page, seed);

    await expect(cards(page)).toHaveCount(4);
    await expect(card(page, "Rack, 2 inside")).toContainText("2 inside");
    await expect(card(page, "Laptop")).not.toContainText("inside");
    await expect(combined(page, 2, "Laptop to Rack")).toBeVisible();
    // One on its own keeps its name.
    await expect(connection(page, "Router to Rack: uplink")).toBeVisible();
    await expect(connection(page, "Rack to Backup: dumps")).toBeAttached();
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  });

  test("an address shows one layer, with faded stand-ins for the outside on either side", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);
    const laptop = card(page, "Laptop, outside Server");
    const backup = card(page, "Backup, outside Server");

    await expect(cards(page)).toHaveCount(4);
    await expect(card(page, "Web app")).toBeVisible();
    await expect(laptop).toBeVisible();
    await expect(laptop.locator(".strata-card")).toHaveCSS("border-style", "dashed");
    await expect(connection(page, "Laptop to Web app: browses")).toBeVisible();
    await expect(connection(page, "Web app to Database: reads")).toBeAttached();
    await expect(connection(page, "Database to Backup: dumps")).toBeAttached();
    const web = await box(card(page, "Web app"));
    expect((await box(laptop)).x + (await box(laptop)).width).toBeLessThan(web.x);
    expect((await box(backup)).x).toBeGreaterThan(web.x + web.width);

    await page.reload();
    await expect(card(page, "Backup, outside Server")).toBeVisible();
    await expect(cards(page)).toHaveCount(4);
  });

  test("a stand-in cannot be selected, moved or deleted", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    const laptop = card(page, "Laptop, outside Server");
    /** Where it is from the Web app, which a pan leaves as it was. */
    const from = async () => {
      const [standIn, web] = [await box(laptop), await box(card(page, "Web app"))];
      return { x: Math.round(standIn.x - web.x), y: Math.round(standIn.y - web.y) };
    };
    const before = await from();

    await laptop.click();
    await expect(selected(page)).toHaveCount(0);
    await expect(page.getByRole("complementary")).toHaveCount(0);
    const at = await middle(laptop);
    // The drag pans the view, as one on empty canvas does.
    await drag(page, at, { x: at.x + 100, y: at.y + 60 });
    expect(await from()).toEqual(before);

    await page.keyboard.press("ControlOrMeta+a");
    await expect(selected(page)).toHaveCount(2);
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await seed.read(model)).revision).toBe(2);
    const after = await seed.read(model);
    expect(after.nodes.find(({ id }) => id === ID.laptop)).toMatchObject({ x: 0, y: 0 });
    expect(after.nodes.find(({ id }) => id === ID.web)).toMatchObject({ x: 0, y: 8 });
  });

  test("a stand-in holds still while a node is dragged", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);
    const laptop = card(page, "Laptop, outside Server");
    const before = await box(laptop);
    const from = await middle(card(page, "Web app"));

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 40, from.y + 40, { steps: 5 });
    expect(await box(laptop)).toEqual(before);
    await page.mouse.up();
  });

  test("a connection is drawn from and to a stand-in, and goes to the node it stands for", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    const backup = card(page, "Backup, outside Server");
    const web = card(page, "Web app");

    await backup.hover();
    await drag(page, await middle(backup.locator('[data-handleid="left"]')), await middle(web));
    await expect(connection(page, "Backup to Web app")).toBeVisible();
    await web.hover();
    await drag(page, await middle(web.locator('[data-handleid="right"]')), await middle(backup));
    await expect(connection(page, "Web app to Backup")).toBeVisible();

    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(7);
    const { edges } = await seed.read(model);
    expect(edges.filter(({ sourceId, targetId }) => sourceId === ID.backup && targetId === ID.web)).toHaveLength(1);
  });

  test("two stand-ins cannot be connected, as the connection would not be shown", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);
    const backup = card(page, "Backup, outside Server");
    const laptop = card(page, "Laptop, outside Server");

    await laptop.hover();
    await drag(page, await middle(laptop.locator('[data-handleid="right"]')), await middle(backup));

    await expect(page.locator(".react-flow__edge")).toHaveCount(4);
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  });

  test("C offers the stand-ins too", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);

    await card(page, "Web app").click();
    await page.keyboard.press("c");
    await page.getByRole("option", { name: "Backup" }).click();

    await expect(connection(page, "Web app to Backup")).toBeVisible();
  });

  test("a new node lands clear of the stand-ins", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);
    await expect(cards(page)).toHaveCount(4);

    await page.keyboard.press("n");
    await page.locator(".react-flow").getByRole("textbox", { name: "Name" }).press("Enter");

    const boxes = await Promise.all((await cards(page).all()).map(box));
    expect(boxes).toHaveLength(5);
    for (const [index, one] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) {
        const apart =
          one.x + one.width <= other.x || other.x + other.width <= one.x ||
          one.y + one.height <= other.y || other.y + other.height <= one.y;
        expect(apart).toBe(true);
      }
    }
  });

  test("an empty layer says how to start it", async ({ page, seed }) => {
    await openRack(page, seed, ID.switch, RACK.slice(0, 8));

    await expect(page.getByText(/to add a node inside Switch/)).toBeVisible();
  });
});

test.describe("combined connections", () => {
  test("selecting one selects and lists them all, and deleting it asks first", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    const line = combined(page, 2, "Laptop to Rack");

    await clickLine(line);
    await expect(line).toHaveClass(/selected/);
    const panel = page.getByRole("complementary", { name: "Selection" });
    await expect(panel).toContainText("2 connections");
    await expect(panel.getByRole("button", { name: "From Laptop to Web app: browses" })).toBeVisible();

    await page.keyboard.press("Delete");
    await expect(question(page)).toHaveAccessibleName("Delete 2 connections?");
    await expect(question(page)).toContainText("They are drawn as one line here.");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(question(page)).toBeHidden();
    await expect(line).toHaveClass(/selected/);

    await page.keyboard.press("Delete");
    await question(page).getByRole("button", { name: "Delete" }).click();
    await expect(line).toHaveCount(0);
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(3);
  });

  test("clicking elsewhere lets all of it go", async ({ page, seed }) => {
    await openRack(page, seed);
    const line = combined(page, 2, "Laptop to Rack");
    await clickLine(line);
    await expect(line).toHaveClass(/selected/);

    await card(page, "Backup").click();

    await expect(line).not.toHaveClass(/selected/);
    await expect(page.getByRole("complementary", { name: "Node" })).toBeVisible();
  });

  test("a box takes it with the two cards it joins", async ({ page, seed }) => {
    await openRack(page, seed);
    const laptop = await box(card(page, "Laptop"));
    const rack = await box(card(page, "Rack, 2 inside"));

    await page.keyboard.down("Shift");
    await drag(page, { x: laptop.x - 20, y: laptop.y - 20 }, { x: rack.x + rack.width + 10, y: rack.y + rack.height + 10 });
    await page.keyboard.up("Shift");

    await expect(selected(page)).toHaveCount(2);
    await expect(combined(page, 2, "Laptop to Rack")).toHaveClass(/selected/);
  });

  test("one connection to a deeper node is that connection, to name and delete", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    await connection(page, "Router to Rack: uplink").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const panel = page.getByRole("complementary", { name: "Connection" });
    await expect(panel.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.type("cable");
    await page.keyboard.press("Enter");

    await expect(connection(page, "Router to Rack: cable")).toBeVisible();
    await expect.poll(async () => (await seed.read(model)).edges.filter(({ name }) => name === "cable")).toHaveLength(1);
  });
});

const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Breadcrumbs" });
const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });
const layer = (model: string, node?: string) => new RegExp(`/models/${model}${node ? `/${node}` : ""}$`);

/** Notes whether the panel was ever there, however briefly. */
async function watchForPanel(page: Page): Promise<() => Promise<boolean>> {
  await page.evaluate(() => {
    const seen = window as unknown as { panel?: boolean };
    new MutationObserver(() => {
      seen.panel ||= document.querySelector('[data-slot="side-panel"]') !== null;
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { panel?: boolean }).panel ?? false);
}

/** Two clicks as far apart as a person's, which leaves time for something to happen between them. */
async function doubleClick(target: Locator): Promise<void> {
  const page = target.page();
  const { x, y } = await middle(target);
  await page.mouse.click(x, y);
  await page.waitForTimeout(150);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}

test.describe("going in and out", () => {
  test("a double-click opens a node to add, name and connect inside it, and the way up selects it", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    // On the left, where the panel would cover nothing and so has no other reason to wait.
    const panelWasThere = await watchForPanel(page);

    await doubleClick(card(page, "Router"));

    await expect(page).toHaveURL(layer(model, ID.router));
    await expect(heading(page)).toHaveText("Router");
    await expect(crumbs(page).getByRole("link", { name: "Home" })).toBeVisible();
    expect(await panelWasThere()).toBe(false);
    for (const name of ["Disk", "Tape"]) {
      await page.keyboard.press("n");
      await nameField(page).fill(name);
      await nameField(page).press("Enter");
    }
    await page.keyboard.press("c");
    await page.getByRole("option", { name: "Disk" }).click();
    await expect(connection(page, "Tape to Disk")).toBeAttached();

    await crumbs(page).getByRole("link", { name: "Home" }).click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Router, 2 inside")).toBeFocused();
    await expect(selected(page)).toHaveCount(1);
    await expect(card(page, "Router, 2 inside")).toHaveClass(/selected/);
  });

  test("O opens the selected node and U goes up, while Enter and the menu still rename", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Rack, 2 inside").click();

    await page.keyboard.press("o");
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(selected(page)).toHaveCount(0);
    await card(page, "Server, 2 inside").click();
    await page.keyboard.press("Enter");
    await nameField(page).fill("Host");
    await nameField(page).press("Enter");
    await card(page, "Host, 2 inside").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(nameField(page)).toBeFocused();
    await nameField(page).press("Escape");
    await card(page, "Host, 2 inside").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open" }).click();
    await expect(page).toHaveURL(layer(model, ID.server));
    await expect(page.getByRole("menu")).toHaveCount(0);

    await page.keyboard.press("u");
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(card(page, "Host, 2 inside")).toBeFocused();
    await expect(card(page, "Host, 2 inside")).toHaveClass(/selected/);
    await page.keyboard.press("u");
    await expect(card(page, "Rack, 2 inside")).toHaveClass(/selected/);
    await page.keyboard.press("u");
    await expect(page).toHaveURL(layer(model));
  });

  test("the browser's back and forward buttons move between layers", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Rack, 2 inside").dblclick();
    await card(page, "Server, 2 inside").dblclick();
    await expect(card(page, "Web app")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(card(page, "Server, 2 inside")).toHaveClass(/selected/);
    await page.goBack();
    await expect(page).toHaveURL(layer(model));
    await page.goForward();
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(cards(page)).toHaveCount(5);
    await expect(selected(page)).toHaveCount(0);
  });

  test("a stand-in opens where its node is, with it selected, by double-click, Enter or O", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);

    await card(page, "Backup, outside Server").dblclick();
    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Backup")).toHaveClass(/selected/);

    for (const key of ["Enter", "o"]) {
      await page.goBack();
      await card(page, "Laptop, outside Server").focus();
      await page.keyboard.press(key);
      await expect(page).toHaveURL(layer(model));
      await expect(card(page, "Laptop")).toHaveClass(/selected/);
      await expect(card(page, "Laptop")).toBeFocused();
    }
  });

  test("coming back to a layer shows it as it was left", async ({ page, seed }) => {
    await openRack(page, seed);
    const rack = card(page, "Rack, 2 inside");
    const { x, y } = await box(page.locator(".react-flow"));
    // Somewhere it would never open: panned and zoomed.
    await drag(page, { x: x + 40, y: y + 400 }, { x: x + 160, y: y + 470 });
    await page.mouse.move(x + 400, y + 200);
    await page.mouse.wheel(0, 150);
    await page.waitForTimeout(300);
    const left = await box(rack);

    await rack.dblclick();
    await expect(card(page, "Switch")).toBeInViewport();
    await page.keyboard.press("u");
    await expect(rack).toHaveClass(/selected/);
    await page.keyboard.press("Escape");

    await expect.poll(async () => Math.round((await box(rack)).x)).toBe(Math.round(left.x));
    expect(Math.round((await box(rack)).y)).toBe(Math.round(left.y));
  });

  test("a place given to a node that had none is kept through leaving and coming back", async ({ page, seed }) => {
    const operations = [...RACK, node(ID.switch.replace(/^./, "e"), "Loose", null, null, ID.rack)];
    await openRack(page, seed, ID.rack, operations);
    const offset = async () => {
      const [loose, server] = [await box(card(page, "Loose")), await box(card(page, "Server, 2 inside"))];
      return { x: Math.round(loose.x - server.x), y: Math.round(loose.y - server.y) };
    };
    const first = await offset();
    // Where it would be put afresh is elsewhere once the others have moved.
    await card(page, "Switch").click();
    for (let step = 0; step < 6; step++) await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Escape");

    await card(page, "Server, 2 inside").dblclick();
    await expect(card(page, "Web app")).toBeVisible();
    await page.keyboard.press("u");
    await expect(card(page, "Loose")).toBeVisible();

    expect(await offset()).toEqual(first);
  });

  for (const how of ["the browser's back button", "a breadcrumb"]) {
    test(`a name being typed is kept on leaving by ${how}`, async ({ page, seed }) => {
      const model = await openRack(page, seed);
      await card(page, "Rack, 2 inside").dblclick();
      await card(page, "Switch").click();
      await page.keyboard.press("Enter");
      await nameField(page).fill("Hub");

      if (how === "a breadcrumb") await crumbs(page).getByRole("link", { name: "Home" }).click();
      else await page.goBack();

      await expect(card(page, "Rack, 2 inside")).toBeVisible();
      await expect.poll(async () => (await seed.read(model)).nodes.find(({ id }) => id === ID.switch)?.name).toBe("Hub");
      // Back into the Rack, which after a breadcrumb is behind and after the back button ahead.
      await (how === "a breadcrumb" ? page.goBack() : page.goForward());
      await expect(card(page, "Hub")).toBeVisible();
      await expect(nameField(page)).toHaveCount(0);
    });
  }

  test("a double-click on a combined connection lists what it stands for", async ({ page, seed }) => {
    await openRack(page, seed);

    await combined(page, 2, "Laptop to Rack").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");

    await expect(page.getByRole("list", { name: "Selected connections" }).getByRole("button")).toHaveCount(2);
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`a layer with stand-ins passes an accessibility check in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await openRack(page, seed, ID.server, [...RACK, node(ID.switch.replace(/^./, "f"), "Cache", 320, 0, ID.server), edge(ID.web, ID.database)]);
    await expect(card(page, "Laptop, outside Server")).toBeVisible();

    await expectAccessible(page);
  });
}
