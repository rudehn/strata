import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, cards, combined, connection, deep, edge, expectCrumbsApart, ID, node, openRack, RACK } from "./rack.ts";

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
  test("a connection that ends deeper than its card says where, apart from the card's own", async ({ page, seed }) => {
    // The rack's Router reaches the Switch inside the Rack. This one is the Rack's own.
    await openRack(page, seed, undefined, [...RACK, edge(ID.router, ID.rack)]);
    const named = (name: string) => page.getByRole("group", { name, exact: true });

    await expect(named("Connection from Router to Rack")).toHaveCount(1);
    await expect(named("Connection from Router to Rack / Switch: uplink")).toHaveCount(1);
    await expect(named("Connection from Rack / Server / Database to Backup: dumps")).toHaveCount(1);
  });

  test("the count of what is inside is at the right of a card, where it cannot be read as a type", async ({ page, seed }) => {
    await openRack(page, seed);
    const rack = card(page, "Rack, 2 inside");

    const [whole, count] = await Promise.all([box(rack), box(rack.getByText("2 inside", { exact: true }))]);

    expect(whole.x + whole.width - (count.x + count.width)).toBeLessThan(20);
  });

  test("the top shows what is in each node only as a count, and draws deeper connections to it", async ({ page, seed }) => {
    await openRack(page, seed);

    await expect(cards(page)).toHaveCount(4);
    await expect(card(page, "Rack, 2 inside")).toContainText("2 inside");
    await expect(card(page, "Laptop")).not.toContainText("inside");
    await expect(combined(page, 2, "Laptop to Rack")).toBeVisible();
    // One on its own keeps its name.
    await expect(connection(page, "Router to Rack / Switch: uplink")).toBeVisible();
    await expect(connection(page, "Rack / Server / Database to Backup: dumps")).toBeAttached();
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  });

  test("an address shows one layer, with rounded stand-ins for the outside on either side", async ({ page, seed }) => {
    await openRack(page, seed, ID.server);
    const laptop = card(page, "Laptop, outside Server");
    const backup = card(page, "Backup, outside Server");

    await expect(cards(page)).toHaveCount(4);
    await expect(card(page, "Web app")).toBeVisible();
    await expect(laptop).toBeVisible();
    await expect(laptop).toHaveCSS("border-radius", "999px");
    await expect(laptop.locator(".strata-card")).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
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

  test("no line of many to one node runs over a stand-in", async ({ page, seed }) => {
    const [room, hub] = [randomUUID(), randomUUID()];
    const outside = (count: number, stem: string, join: (id: string) => Operation) =>
      Array.from({ length: count }, (_, n) => {
        const id = randomUUID();
        return [node(id, `${stem} ${n + 1}`, 0, 0), join(id)];
      }).flat();
    await openRack(page, seed, room, [
      node(room, "Room", 0, 0),
      node(hub, "Hub", 0, 0, room),
      ...outside(9, "Sensor", (id) => edge(id, hub, "reports")),
      ...outside(12, "Screen", (id) => edge(hub, id, "drives")),
    ]);
    await expect(cards(page)).toHaveCount(22);
    await expect(page.locator(".react-flow__edge")).toHaveCount(21);

    const crossed = await page.locator(".react-flow").evaluate((flow) => {
      const standIns = [...flow.querySelectorAll(".react-flow__node-standIn")].map((it) => it.getBoundingClientRect());
      return [...flow.querySelectorAll<SVGPathElement>(".react-flow__edge-path")].flatMap((path) => {
        const points = Array.from({ length: 501 }, (_, n) =>
          path.getPointAtLength((path.getTotalLength() * n) / 500).matrixTransform(path.getScreenCTM()!),
        );
        // A line starts on the border of its own card, which has round ends, so what counts is being inside that
        // shape by more than a pixel: nearer than its radius less one to the straight line along its middle.
        return standIns.filter((card) => {
          const radius = card.height / 2;
          return points.some((p) => {
            const along = Math.min(Math.max(p.x, card.left + radius), card.right - radius);
            return Math.hypot(p.x - along, p.y - (card.top + radius)) < radius - 1;
          });
        });
      }).length;
    });
    expect(crossed).toBe(0);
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
    const details = page.getByRole("complementary");
    await expect(details.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Laptop");
    await expect(details.getByRole("button", { name: "Delete" })).toHaveCount(0);
    await details.getByRole("button", { name: "Close" }).click();
    await expect(details).toHaveCount(0);
    const at = await middle(laptop);
    const shown = await box(laptop);
    // A drag that starts on it moves neither it nor the view.
    await drag(page, at, { x: at.x + 100, y: at.y + 60 });
    expect(await box(laptop)).toEqual(shown);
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

  test("two stand-ins can be connected, which is said as the layer does not show it", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);
    const backup = card(page, "Backup, outside Server");
    const laptop = card(page, "Laptop, outside Server");

    await laptop.hover();
    await drag(page, await middle(laptop.locator('[data-handleid="right"]')), await middle(backup));

    await expect(page.getByRole("button", { name: "Go there" })).toBeVisible();
    await expect(page.locator(".react-flow__edge")).toHaveCount(4);
    await expect.poll(async () => (await seed.read(model)).edges.length).toBe(6);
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

    await expect(page.getByText(/Nothing is inside Switch yet\..*to add a node/)).toBeVisible();
  });
});

test.describe("what a line says", () => {
  const [hub, port, group, pad, box] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
  const typed = (sourceId: string, targetId: string, type: string, name = ""): Operation => ({
    op: "addEdge",
    edge: { id: randomUUID(), sourceId, targetId, type, name, color: null, pattern: null, properties: {} },
  });
  /** A Hub with a port, joined to one of the things in a Group, and by two kinds of connection to another node. */
  const HUB: Operation[] = [
    node(hub, "Hub", 0, 0),
    node(port, "Port 1", 0, 0, hub),
    node(group, "Group", 560, 0),
    node(pad, "Pad", 0, 0, group),
    node(box, "Box", 0, 240, group),
    typed(port, pad, "cable", "Fiber"),
    typed(hub, box, "radio"),
  ];
  const label = (page: Page, text: string) => page.locator(".strata-edge-name", { hasText: text });

  test("a port joined to one of a group's things says so, under how it is joined", async ({ page, seed }) => {
    await openRack(page, seed, undefined, [...HUB.slice(0, -1)]);
    const line = label(page, "Fiber");

    await expect(line.locator(".strata-edge-main")).toHaveText("Fiber");
    await expect(line.locator(".strata-edge-ends")).toHaveText("Port 1 to Pad");
    expect((await line.boundingBox())!.height).toBeCloseTo(31, 0);
    await expect(connection(page, "Hub / Port 1 to Group / Pad: Fiber (cable)")).toBeAttached();
  });

  test("several are counted by type, and an end they do not share is not named", async ({ page, seed }) => {
    await openRack(page, seed, undefined, HUB);

    await expect(label(page, "cable, radio").locator(".strata-edge-main")).toHaveText("cable, radio");
    await expect(label(page, "cable, radio").locator(".strata-edge-ends")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Connections from Hub to Group: cable, radio" })).toBeAttached();
  });

  for (const how of ["pointing at it", "focus", "selecting it"] as const) {
    test(`${how} shows the whole of a line's text`, async ({ page, seed }) => {
      await openRack(page, seed, undefined, HUB.slice(0, -1));
      const line = label(page, "Fiber");
      await expect(line).not.toHaveClass(/whole/);
      const group = connection(page, "Hub / Port 1 to Group / Pad: Fiber (cable)");

      if (how === "pointing at it") await line.hover();
      else if (how === "focus") await group.focus();
      else await clickLine(group);

      await expect(line).toHaveClass(/whole/);
      await expect(line.locator(".strata-edge-main")).toHaveText("Fiber (cable)");
      await expect(line.locator(".strata-edge-ends")).toHaveText("Hub / Port 1 to Group / Pad");
    });
  }

  test("renaming a node deeper down is said on the line at once", async ({ page, seed }) => {
    const model = await openRack(page, seed, undefined, HUB.slice(0, -1));
    await expect(label(page, "Port 1 to Pad")).toBeVisible();

    await seed.change(model, [{ op: "updateNode", id: port, set: { name: "WAN" } }]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(label(page, "WAN to Pad")).toBeVisible();
  });

  test("the panel heads the list of a selected line with what the line says", async ({ page, seed }) => {
    await openRack(page, seed, undefined, [...HUB, typed(hub, pad, "radio")]);

    await clickLine(page.getByRole("group", { name: "Connections from Hub to Group: radio ×2, cable" }));

    const panel = page.getByRole("complementary", { name: "Hub to Group" });
    await expect(panel.locator("p").first()).toHaveText("radio ×2, cable");
    await expect(panel).not.toContainText("3 connections");
  });
});

test.describe("combined connections", () => {
  test("selecting one selects and lists them all, and deleting it asks first", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    const line = combined(page, 2, "Laptop to Rack");

    await clickLine(line);
    await expect(line).toHaveClass(/selected/);
    const panel = page.getByRole("complementary", { name: "Laptop to Rack" });
    await expect(panel).toContainText("2 connections");
    await expect(panel.getByRole("button", { name: "From Laptop to Web app, in Rack / Server: browses", exact: true })).toBeVisible();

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

    // Not the Backup, which the panel has left beyond the canvas's edge.
    await card(page, "Router").click();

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

    await connection(page, "Router to Rack / Switch: uplink").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const panel = page.getByRole("complementary", { name: "Router to Switch" });
    await expect(panel.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.type("cable");
    await page.keyboard.press("Enter");

    await expect(connection(page, "Router to Rack / Switch: cable")).toBeVisible();
    await expect.poll(async () => (await seed.read(model)).edges.filter(({ name }) => name === "cable")).toHaveLength(1);
  });
});

const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Breadcrumbs" });
const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });
const layer = (model: string, node?: string) => new RegExp(`/models/${model}${node ? `/${node}` : ""}$`);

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
    await doubleClick(card(page, "Router"));

    await expect(page).toHaveURL(layer(model, ID.router));
    await expect(heading(page)).toHaveText("Router");
    await expect(crumbs(page).getByRole("link", { name: "Home" })).toBeVisible();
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
    await expect(card(page, "Server, 2 inside")).toHaveClass(/selected/);
  });

  test("a stand-in opens its own node, by double-click, Enter or O", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);

    await card(page, "Backup, outside Server").dblclick();
    await expect(page).toHaveURL(layer(model, ID.backup));
    await expect(heading(page)).toHaveText("Backup");

    for (const key of ["Enter", "o"]) {
      await page.goBack();
      await card(page, "Laptop, outside Server").focus();
      await page.keyboard.press(key);
      await expect(page).toHaveURL(layer(model, ID.laptop));
      await expect(heading(page)).toHaveText("Laptop");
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
    const operations = [...RACK, node(randomUUID(), "Loose", null, null, ID.rack)];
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

    await expect(page.getByRole("list", { name: "Selected connections" }).getByRole("button", { name: /^From/ })).toHaveCount(2);
  });
});

for (const width of [1440, 700]) {
  test(`breadcrumbs five levels deep with long names fit at ${width} px`, async ({ page, seed }) => {
    await page.setViewportSize({ width, height: 700 });
    const { ids, names, operations } = deep();
    const model = await openRack(page, seed, ids[4], operations);

    await expect(heading(page)).toHaveText(names[4]!);
    await expectCrumbsApart(page);
    // The model and the two nearest containers, and a menu of those between.
    await expect(crumbs(page).getByRole("link")).toHaveCount(3);
    await crumbs(page).getByRole("button", { name: "2 more levels" }).click();
    await page.getByRole("menuitem", { name: names[1]! }).click();
    await expect(page).toHaveURL(layer(model, ids[1]));
    await expect(card(page, `${names[2]}, 1 inside`)).toHaveClass(/selected/);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`a layer with stand-ins passes an accessibility check in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await openRack(page, seed, ID.server, [...RACK, node(randomUUID(), "Cache", 320, 0, ID.server), edge(ID.web, ID.database)]);
    await expect(card(page, "Laptop, outside Server")).toBeVisible();

    await expectAccessible(page);
  });
}

/** Has the page read the model again, as on return to the tab. */
const look = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test.describe("the panel", () => {
  const panel = (page: Page) => page.getByRole("complementary");

  test("Details shows the open node when nothing is selected, and the model at the top", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.rack);

    await page.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "Node" });
    await expect(details.getByRole("textbox", { name: "Name" })).toHaveValue("Rack");
    await expect(details.getByRole("button", { name: /^Open/ })).toHaveCount(0);
    await details.getByRole("textbox", { name: "Name" }).fill("Cabinet");
    await details.getByRole("textbox", { name: "Name" }).press("Enter");
    await expect(heading(page)).toHaveText("Cabinet");
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);

    await crumbs(page).getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Cabinet, 2 inside")).toHaveClass(/selected/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("complementary")).toHaveCount(0);
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("complementary", { name: "Model" })).toBeVisible();
  });

  test("a node has an Open button that says how many are inside", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    await card(page, "Rack, 2 inside").click();
    await panel(page).getByRole("button", { name: "Open · 2 inside" }).click();

    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(panel(page)).toHaveCount(0);
    await card(page, "Switch").click();
    await expect(panel(page).getByRole("button", { name: "Open", exact: true })).toBeVisible();
  });

  test("the connection list says where an end in another layer is, and goes to it", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);

    await card(page, "Database").click();
    await expect(panel(page).getByRole("button", { name: "From Web app, in Rack / Server: reads" })).toBeVisible();
    const out = panel(page).getByRole("button", { name: "To Backup, at the top: dumps", exact: true });
    await expect(out).toContainText("at the top");
    await expect(panel(page).getByRole("button", { name: "From Laptop, at the top: queries" })).toBeVisible();
    await out.click();

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Backup")).toHaveClass(/selected/);
    await expect(card(page, "Backup")).toBeFocused();
    await expect(panel(page).getByRole("button", { name: "From Database, in Rack / Server: dumps" })).toBeVisible();
  });

  test("a connection in the list of a combined one is gone to where it is drawn", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await clickLine(combined(page, 2, "Laptop to Rack"));

    await panel(page).getByRole("button", { name: "Show the connection from Laptop to Database, in Rack / Server: queries" }).click();

    await expect(page).toHaveURL(layer(model, ID.server));
    await expect(connection(page, "Laptop to Database: queries")).toHaveClass(/selected/);
    await expect(page.getByRole("complementary", { name: "Laptop to Database" })).toBeVisible();
  });

  const fromInside = (page: Page) => panel(page).getByRole("list", { name: "From inside" });
  const rows = (page: Page) =>
    fromInside(page)
      .getByRole("button", { name: /^From/ })
      .evaluateAll((buttons) => buttons.map((each) => each.getAttribute("aria-label")));

  test("a card lists the lines on it that belong to something inside, and goes to the one chosen", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    await card(page, "Rack, 2 inside").click();
    await expect(panel(page).getByRole("heading", { name: "From inside" })).toBeVisible();
    // Incoming first. The one from the Web app to the Database is wholly inside, and on no card up here.
    expect(await rows(page)).toEqual([
      "From Laptop, at the top, to Database, in Server: queries",
      "From Router, at the top, to Switch: uplink",
      "From Laptop, at the top, to Web app, in Server: browses",
      "From Database, in Server, to Backup, at the top: dumps",
    ]);
    await fromInside(page)
      .getByRole("button", { name: "Show the connection from Laptop, at the top, to Database, in Server: queries" })
      .click();

    await expect(page).toHaveURL(layer(model, ID.server));
    await expect(connection(page, "Laptop to Database: queries")).toHaveClass(/selected/);
    await expect(connection(page, "Laptop to Database: queries")).toBeFocused();
    await expect(page.getByRole("complementary", { name: "Laptop to Database" })).toBeVisible();
  });

  test("a connection from inside whose type is hidden is listed, and shown again on going to it", async ({ page, seed }) => {
    const cable: Operation = {
      op: "addEdge",
      edge: { id: randomUUID(), sourceId: ID.switch, targetId: ID.backup, type: "cabling", name: "spare", color: null, pattern: null, properties: {} },
    };
    const model = await openRack(page, seed, undefined, [...RACK, cable]);
    await page.getByRole("button", { name: /^Connections/ }).click();
    await page.getByRole("dialog", { name: "Connections" }).getByRole("checkbox", { name: "cabling" }).click();
    await page.keyboard.press("Escape");
    await expect(connection(page, "Rack / Switch to Backup: spare")).toHaveCount(0);

    await card(page, "Rack, 2 inside").click();
    await fromInside(page).getByRole("button", { name: "Show the connection from Switch to Backup, at the top: spare (cabling)" }).click();

    // Up here it is one line with the Database's, so it is gone to in the Rack, where it has one of its own.
    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(connection(page, "Switch to Backup: spare")).toHaveClass(/selected/);
    await expect(page.getByRole("button", { name: "Connections", exact: true })).toBeVisible();
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`Details of the open node lists what is from inside, in the ${colorScheme} theme`, async ({ page, seed }) => {
      await page.emulateMedia({ colorScheme });
      await openRack(page, seed, ID.server);

      await page.getByRole("button", { name: "Details" }).click();

      expect(await rows(page)).toEqual([
        "From Laptop, at the top, to Database: queries",
        "From Laptop, at the top, to Web app: browses",
        "From Database to Backup, at the top: dumps",
      ]);
      await expectAccessible(page);
    });
  }

  test("deleting a node says what is inside it", async ({ page, seed }) => {
    await openRack(page, seed);

    await card(page, "Rack, 2 inside").click();
    await page.keyboard.press("Delete");

    await expect(question(page)).toContainText("4 nodes inside and 5 connections go with it.");
  });

  test("a node moved elsewhere by another tab is no longer selected", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.rack);
    await card(page, "Switch").click();
    await expect(panel(page)).toBeVisible();

    await seed.change(model, [{ op: "updateNode", id: ID.switch, set: { parentId: null } }]);
    await look(page);

    await expect(panel(page)).toHaveCount(0);
  });
});

test.describe("an undo or redo of something out of view", () => {
  test("says what it did and offers to go there", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Router").click();
    await page.keyboard.press("Enter");
    await nameField(page).fill("Modem");
    await nameField(page).press("Enter");
    // The panel narrows the canvas, which leaves the Backup beyond its edge: it is closed first, as a person would have
    // to. Playwright would scroll the canvas instead, which React Flow undoes on the next frame.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("complementary")).toHaveCount(0);
    await card(page, "Backup").dblclick();
    await expect(heading(page)).toHaveText("Backup");

    await page.keyboard.press("ControlOrMeta+z");

    await expect(page.getByText("Undone: Rename Router to Modem")).toBeVisible();
    await page.getByRole("button", { name: "Go there" }).click();
    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Router")).toHaveClass(/selected/);
    await expect(card(page, "Router")).toBeFocused();
    await expect(page.getByText("Undone: Rename Router to Modem")).toHaveCount(0);

    await page.goBack();
    await expect(heading(page)).toHaveText("Backup");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(page.getByText("Redone: Rename Router to Modem")).toBeVisible();
    await page.getByRole("button", { name: "Go there" }).click();
    await expect(card(page, "Modem")).toHaveClass(/selected/);
  });

  test("says nothing of one that shows", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByRole("button", { name: "Undo" })).not.toHaveAttribute("aria-disabled", "true");

    await page.keyboard.press("ControlOrMeta+z");

    await expect(page.getByRole("button", { name: "Redo" })).not.toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(/^Undone:/)).toHaveCount(0);
  });
});

test.describe("when the open node goes", () => {
  const gone = (page: Page, name: string) => page.getByText(`“${name}” is no longer there`);

  test("deleted by another tab, the nearest container left opens, with a message", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);

    await seed.change(model, [{ op: "removeNode", id: ID.server }]);
    await look(page);

    await expect(page).toHaveURL(layer(model, ID.rack));
    await expect(gone(page, "Server")).toBeVisible();
    await expect(page.getByText("Showing Rack.")).toBeVisible();
    await expect(card(page, "Switch")).toBeVisible();
  });

  test("with its containers, the top opens", async ({ page, seed }) => {
    const model = await openRack(page, seed, ID.server);

    await seed.change(model, [{ op: "removeNode", id: ID.rack }]);
    await look(page);

    await expect(page).toHaveURL(layer(model));
    await expect(page.getByText("Showing the top of the model.")).toBeVisible();
  });

  test("by undoing what made it, its container opens", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await page.keyboard.press("n");
    await nameField(page).press("Enter");
    await card(page, "New node").dblclick();
    await expect(heading(page)).toHaveText("New node");

    // The naming was no change of its own, so this takes the node back.
    await page.keyboard.press("ControlOrMeta+z");

    await expect(page).toHaveURL(layer(model));
    await expect(gone(page, "New node")).toBeVisible();
    await expect(cards(page)).toHaveCount(4);
  });

  for (const where of ["a name on the canvas", "a field in the panel", "a drag"] as const) {
    test(`in the middle of ${where}, nothing of it goes to another node`, async ({ page, seed }) => {
      // To hold back what a field saves by itself after a pause, which could otherwise be sent between the node going on
      // the server and the page hearing of it.
      await page.clock.install();
      const model = await openRack(page, seed, ID.server);
      if (where === "a drag") {
        const from = await middle(card(page, "Web app"));
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + 60, from.y + 60, { steps: 5 });
      } else {
        await card(page, "Web app").click();
        if (where === "a name on the canvas") await page.keyboard.press("Enter");
        else await page.getByRole("complementary").getByRole("textbox", { name: "Description" }).click();
        await page.clock.pauseAt(Date.now() + 60_000);
        await page.keyboard.type("Half ");
      }

      await seed.change(model, [{ op: "removeNode", id: ID.server }]);
      const { revision } = await seed.read(model);
      await look(page);

      await expect(gone(page, "Server")).toBeVisible();
      await page.clock.resume();
      if (where === "a drag") await page.mouse.up();
      else {
        await expect(page.getByText(/was not saved/)).toBeVisible();
        // What is typed on was meant for the field, and means nothing.
        await page.keyboard.type("nc");
        await page.keyboard.press("Delete");
      }
      // The Switch, and the Router it is connected to.
      await expect(cards(page)).toHaveCount(2);
      await expect(page.getByRole("dialog", { name: /Connect to|Delete/ })).toHaveCount(0);
      expect((await seed.read(model)).revision).toBe(revision);
    });
  }

  test("an address that names no node opens the top, with a message", async ({ page, seed }) => {
    const model = await openRack(page, seed);

    await page.goto(`/models/${model}/10000000-0000-4000-8000-00000000dead`);

    await expect(page).toHaveURL(layer(model));
    await expect(page.getByText("There is no such node")).toBeVisible();
    await expect(cards(page)).toHaveCount(4);
  });
});
