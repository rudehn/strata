// Back and forward through the browser's history: each step keeps what was selected or looked at, the panel and the view.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test, zoomToFit } from "./fixtures.ts";
import { card, combined, edge, ID, node, openRack, RACK } from "./rack.ts";

const panel = (page: Page) => page.getByRole("complementary");
const body = (page: Page) => page.locator('[data-slot="side-panel-body"]');
const selected = (page: Page) => page.locator(".react-flow__node.selected");
const nameField = (page: Page) => panel(page).getByRole("textbox", { name: "Name" });
const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((it) => (it as HTMLElement).style.transform);
const scrolled = (page: Page) => body(page).evaluate((it) => it.scrollTop);
const at = (model: string, layer?: string) => new RegExp(`/models/${model}${layer ? `/${layer}` : ""}$`);
const title = (page: Page, name: string) => expect(nameField(page)).toHaveValue(name);

/** Once nothing moves it any more. */
async function settledView(page: Page): Promise<string> {
  let was = "";
  await expect
    .poll(async () => {
      const now = await view(page);
      const same = now === was;
      was = now;
      return same;
    }, { intervals: [300] })
    .toBe(true);
  return was;
}

/** Pans by dragging the canvas where nothing is, which leaves what is selected alone. */
async function pan(page: Page, dx: number, dy: number): Promise<string> {
  const from = await page.locator(".react-flow").evaluate((flow) => {
    const { left, right, top, bottom } = flow.getBoundingClientRect();
    for (let y = bottom - 60; y > top; y -= 40) {
      for (let x = left + 60; x < right - 320; x += 40) {
        if (document.elementFromPoint(x, y)?.matches(".react-flow__pane")) return { x, y };
      }
    }
    throw new Error("There is nowhere to take hold of.");
  });
  const before = await view(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => view(page)).not.toBe(before);
  return settledView(page);
}

async function find(page: Page, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("combobox", { name: "Search the model" })).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** The rack, and a Web app with more connections than the panel can show without scrolling. */
const BUSY = [
  ...RACK,
  ...Array.from({ length: 20 }, (_, n) => {
    const id = randomUUID();
    return [node(id, `Client ${n + 10}`, n * 200, 600), edge(id, ID.web, "calls")];
  }).flat(),
];

test("Back gives the selection, the panel's scroll and the view as they were left, and Forward the other", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server, BUSY);
  await card(page, "Web app").click();
  await title(page, "Web app");
  const row = panel(page).getByRole("button", { name: "From Client 25, at the top: calls" });
  await row.scrollIntoViewIfNeeded();
  const scroll = await scrolled(page);
  expect(scroll).toBeGreaterThan(100);
  // With what is selected half out of sight, which nothing is to mend on coming back.
  const left = await pan(page, 700, -40);

  await row.click();
  await expect(page).toHaveURL(at(model));
  await title(page, "Client 25");
  const there = await settledView(page);

  await page.goBack();
  await expect(page).toHaveURL(at(model, ID.server));
  await expect(selected(page)).toHaveCount(1);
  await title(page, "Web app");
  await expect.poll(() => scrolled(page)).toBe(scroll);
  expect(await settledView(page)).toBe(left);

  await page.goForward();
  await expect(page).toHaveURL(at(model));
  await title(page, "Client 25");
  expect(await settledView(page)).toBe(there);
});

test("a search within the layer is a step, and Back stays in the layer with the earlier selection and view", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Web app");
  await expect(page).toHaveURL(at(model, ID.server));
  await title(page, "Web app");
  const left = await pan(page, 40, -200);

  await find(page, "Database");
  await title(page, "Database");

  await page.goBack();
  await expect(page).toHaveURL(at(model, ID.server));
  await title(page, "Web app");
  await expect(card(page, "Web app")).toHaveClass(/selected/);
  expect(await settledView(page)).toBe(left);
  await page.goForward();
  await title(page, "Database");
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(at(model));
});

test("going to where one already is adds no step", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Database");
  await title(page, "Database");

  await find(page, "Database");
  await title(page, "Database");

  await page.goBack();
  await expect(page).toHaveURL(at(model));
});

test("a plain click is no step, and Back after it leaves the layer", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await card(page, "Rack, 2 inside").dblclick();
  await card(page, "Switch").click();
  await title(page, "Switch");
  await card(page, "Server, 2 inside").click();
  await title(page, "Server");

  await page.goBack();

  await expect(page).toHaveURL(at(model));
  await expect(card(page, "Rack, 2 inside")).toHaveClass(/selected/);
  await page.goForward();
  await title(page, "Server");
});

test("three quick Backs come to the third step back as it was left", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await card(page, "Router").click();
  await title(page, "Router");
  await find(page, "Server");
  await find(page, "Web app");
  await find(page, "Database");
  await title(page, "Database");

  await page.evaluate(() => {
    history.back();
    history.back();
    history.back();
  });

  await expect(page).toHaveURL(at(model));
  await title(page, "Router");
  await page.goForward();
  await title(page, "Server");
  await page.goForward();
  await title(page, "Web app");
});

test("what has been deleted since is left out without a word", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Web app");
  await title(page, "Web app");
  await page.keyboard.press("Escape");
  await card(page, "Web app").click();
  await title(page, "Web app");
  await find(page, "Router");
  await title(page, "Router");
  await seed.change(model, [{ op: "removeNode", id: ID.web }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.server));
  await expect(card(page, "Database")).toBeVisible();
  await expect(selected(page)).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByText(/no longer|no such/)).toHaveCount(0);
});

test("a looked at card and a list come back, and not once there is no card for them", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  await card(page, "Laptop, outside Server").click();
  await title(page, "Laptop");

  await find(page, "Router");
  await title(page, "Router");
  await page.goBack();
  await expect(page).toHaveURL(at(model, ID.server));
  await title(page, "Laptop");
  await expect(selected(page)).toHaveCount(0);

  await page.goForward();
  await title(page, "Router");
  // With nothing to reach the Laptop by, it has no card in the Server.
  const { edges } = await seed.read(model);
  await seed.change(
    model,
    edges.filter(({ sourceId }) => sourceId === ID.laptop).map(({ id }) => ({ op: "removeEdge" as const, id })),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.goBack();
  await expect(card(page, "Web app")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test("a list that was open comes back", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server, BUSY);
  await zoomToFit(page);
  await page.locator(".react-flow__node-more").first().click();
  const list = panel(page).getByRole("list", { name: "Connections" });
  await expect(list).toBeVisible();

  await find(page, "Router");
  await title(page, "Router");
  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.server));
  await expect(list).toBeVisible();
});

test("U selects the node come up from, and Back does not", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  await page.keyboard.press("u");
  await expect(card(page, "Server, 2 inside")).toHaveClass(/selected/);
  await page.keyboard.press("u");
  await expect(card(page, "Rack, 2 inside")).toHaveClass(/selected/);

  // From the top, where nothing is selected, deep down and back.
  await page.keyboard.press("Escape");
  await find(page, "Web app");
  await expect(page).toHaveURL(at(model, ID.server));
  await page.goBack();
  await expect(page).toHaveURL(at(model));
  await expect(card(page, "Rack, 2 inside")).toBeVisible();
  await expect(selected(page)).toHaveCount(0);
});

test("a name half typed when Back is pressed within a layer is saved", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Web app");
  await find(page, "Database");
  await nameField(page).fill("Store");

  await page.goBack();

  await title(page, "Web app");
  await expect.poll(async () => (await seed.read(model)).nodes.find(({ id }) => id === ID.database)?.name).toBe("Store");
  await page.goForward();
  await title(page, "Store");
});

test("an empty node is as it was left, its details open or closed", async ({ page, seed }) => {
  await openRack(page, seed);
  await find(page, "Router");
  await page.keyboard.press("o");
  await title(page, "Router");

  await find(page, "Laptop");
  await title(page, "Laptop");
  await page.goBack();
  await title(page, "Router");
  await expect(selected(page)).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.goForward();
  await title(page, "Laptop");
  await page.goBack();
  await expect(page.locator(".react-flow")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test("a step kept in a layer above one that is taken away is still there", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.rack);
  await card(page, "Switch").click();
  await title(page, "Switch");
  await find(page, "Web app");
  await title(page, "Web app");
  await seed.change(model, [{ op: "removeNode", id: ID.server }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(at(model, ID.rack));
  await expect(page.getByText("“Server” is no longer there")).toBeVisible();

  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.rack));
  await title(page, "Switch");
});

test("the steps last while the page is open, through leaving the model", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  await card(page, "Web app").click();
  await title(page, "Web app");
  const left = await pan(page, 40, -150);
  await page.getByRole("link", { name: "Strata" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.server));
  await title(page, "Web app");
  expect(await settledView(page)).toBe(left);
});

test("Back pressed before a layer has shown what was gone to leaves the view as it was", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  await card(page, "Database").click();
  await title(page, "Database");
  // With the Laptop's card out of sight, so that showing it here would move the view.
  const left = await pan(page, -600, 0);
  // Frames come late from here on, as on a busy machine.
  await page.evaluate(() => {
    window.requestAnimationFrame = (then) => window.setTimeout(() => then(performance.now()), 1000);
    window.cancelAnimationFrame = (frame) => window.clearTimeout(frame);
  });

  await panel(page).getByRole("button", { name: /^From Laptop/ }).click();
  await expect(page).toHaveURL(at(model));
  // The top is drawn, and has yet to show the Laptop.
  await expect(card(page, "Laptop")).toBeVisible();
  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.server));
  await title(page, "Database");
  // Past when the late frame came.
  await page.waitForTimeout(1500);
  expect(await view(page)).toBe(left);
});

test("a name half typed for a looked at card is saved when Back is pressed", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server);
  await find(page, "Database");
  await card(page, "Laptop, outside Server").click();
  await title(page, "Laptop");
  await nameField(page).fill("Tablet");

  await page.goBack();

  await expect.poll(async () => (await seed.read(model)).nodes.find(({ id }) => id === ID.laptop)?.name).toBe("Tablet");
  await expect(page).toHaveURL(at(model, ID.server));
  await expect(panel(page)).toHaveCount(0);
});

test("a row of a list that stays in the layer is a step, and Back gives the list", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.server, BUSY);
  await zoomToFit(page);
  await page.locator(".react-flow__node-more").first().click();
  const list = panel(page).getByRole("list", { name: "Connections" });
  await list.getByRole("button", { name: /^Show the connection/ }).first().click();
  const marked = panel(page).getByRole("list", { name: "Selected connections" });
  await expect(marked).toBeVisible();

  await page.goBack();

  await expect(page).toHaveURL(at(model, ID.server));
  await expect(list).toBeVisible();
  await page.goForward();
  await expect(marked).toBeVisible();
});

/** Two nodes that nothing connects, which a key deletes without asking. */
async function lamps(page: Page, seed: Parameters<typeof openRack>[1]) {
  const [lamp, fan] = [randomUUID(), randomUUID()];
  const model = await openRack(page, seed, undefined, [node(lamp, "Lamp", 0, 0), node(fan, "Fan", 0, 240)]);
  await card(page, "Lamp").click();
  await title(page, "Lamp");
  await find(page, "Fan");
  await title(page, "Fan");
  return { model, lamp };
}

test("what is typed in the chat stays typing when Back selects a node", async ({ page, seed }) => {
  const { model, lamp } = await lamps(page, seed);
  await panel(page).getByRole("tab", { name: "Chat" }).click();
  const message = panel(page).getByRole("textbox", { name: "Message" });
  await message.pressSequentially("What is thiss");

  await page.goBack();
  await expect(card(page, "Lamp")).toHaveClass(/selected/);
  await page.keyboard.press("Backspace");

  await expect(message).toHaveValue("What is this");
  await expect(card(page, "Lamp")).toBeVisible();
  expect((await seed.read(model)).nodes.map(({ id }) => id)).toContain(lamp);
});

test("what was being typed into the search deletes nothing when Back closes it", async ({ page, seed }) => {
  const { model, lamp } = await lamps(page, seed);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Fa");

  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page, "Lamp")).toHaveClass(/selected/);
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(500);

  await expect(card(page, "Lamp")).toBeVisible();
  expect((await seed.read(model)).nodes.map(({ id }) => id)).toContain(lamp);
});

/** As BUSY, with two connections that can be searched for among those behind "N more". */
const NAMED = BUSY.map((operation) => {
  if (operation.op !== "addEdge" || operation.edge.name !== "calls") return operation;
  const source = BUSY.find((other) => other.op === "addNode" && other.node.id === operation.edge.sourceId);
  const name = source?.op === "addNode" ? { "Client 29": "zulu", "Client 28": "yankee" }[source.node.name] : undefined;
  return name ? { ...operation, edge: { ...operation.edge, name } } : operation;
});
const marked = (page: Page) => panel(page).getByRole("list", { name: "Selected connections" }).locator("[aria-current]");

test("a connection of a combined line gone to again is a step again", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, NAMED);
  await find(page, "zulu");
  await expect(marked(page)).toContainText("Client 29");
  await card(page, "Database").click();
  await title(page, "Database");

  await find(page, "zulu");
  await expect(marked(page)).toContainText("Client 29");
  await page.goBack();

  await title(page, "Database");
});

test("another connection of the selected line is a step, and Back marks the one before", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, NAMED);
  await find(page, "zulu");
  await expect(marked(page)).toContainText("Client 29");
  // The keyboard goes to the row a moment after, and would be taken from a search opened before.
  await expect(marked(page)).toBeFocused();
  await find(page, "yankee");
  await expect(marked(page)).toContainText("Client 28");

  await page.goBack();

  await expect(marked(page)).toContainText("Client 29");
  await page.goForward();
  await expect(marked(page)).toContainText("Client 28");
});

test("a move in hand is kept when Back is pressed within a layer", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Web app");
  await find(page, "Database");
  await title(page, "Database");
  await expect(card(page, "Database")).toBeFocused();

  await page.keyboard.down("ArrowDown");
  await page.goBack();
  await page.keyboard.up("ArrowDown");

  await title(page, "Web app");
  await expect.poll(async () => (await seed.read(model)).nodes.find(({ id }) => id === ID.database)?.y).toBeGreaterThan(240);
});

test("a combined line that has gained a connection comes back whole", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await combined(page, 2, "Laptop to Rack").focus();
  await page.keyboard.press("Enter");
  const list = panel(page).getByRole("list", { name: "Selected connections" });
  await expect(list.getByRole("button", { name: /^Show the connection/ })).toHaveCount(2);
  await find(page, "Web app");
  await title(page, "Web app");
  await seed.change(model, [edge(ID.laptop, ID.switch, "locks")]);
  // Read again before going back: what comes to a line that is already on screen lets it go.
  const read = page.waitForResponse((response) => response.url().endsWith(`/api/models/${model}`));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await read;

  await page.goBack();

  await expect(list.getByRole("button", { name: /^Show the connection/ })).toHaveCount(3);
  await expect(combined(page, 3, "Laptop to Rack")).toHaveClass(/selected/);
});

test("the panel's scroll is kept while the chat is showing", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, BUSY);
  await card(page, "Web app").click();
  await panel(page).getByRole("button", { name: "From Client 25, at the top: calls" }).scrollIntoViewIfNeeded();
  const scroll = await scrolled(page);
  expect(scroll).toBeGreaterThan(100);
  const tab = (name: string) => panel(page).getByRole("tab", { name }).click();
  await tab("Chat");

  await find(page, "Router");
  await page.goBack();
  await tab("Details");

  await title(page, "Web app");
  await expect.poll(() => scrolled(page)).toBe(scroll);
});

test("a name half typed on a card is saved when Back is pressed", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Web app");
  await find(page, "Database");
  await title(page, "Database");
  await expect(card(page, "Database")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.locator(".react-flow input").fill("Store");

  await page.goBack();

  await title(page, "Web app");
  await expect.poll(async () => (await seed.read(model)).nodes.find(({ id }) => id === ID.database)?.name).toBe("Store");
});

test("what has been moved to another layer since is left out", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await find(page, "Web app");
  await title(page, "Web app");
  await find(page, "Database");
  await title(page, "Database");
  await seed.change(model, [{ op: "updateNode", id: ID.web, set: { parentId: ID.rack, x: 640, y: 0 } }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card(page, "Web app, outside Server")).toBeVisible();

  await page.goBack();

  await expect(panel(page)).toHaveCount(0);
  await expect(selected(page)).toHaveCount(0);
});

test("a connection selected on its own comes back on its own, though its line stands for several", async ({ page, seed }) => {
  await openRack(page, seed);
  await card(page, "Laptop").click();
  await title(page, "Laptop");
  await page.keyboard.press("c");
  await page.keyboard.type("Switch");
  await page.keyboard.press("Enter");
  const heading = panel(page).getByRole("heading", { name: "Laptop to Switch", exact: true });
  await expect(heading).toBeAttached();
  await expect(combined(page, 3, "Laptop to Rack")).toBeVisible();
  await find(page, "Router");
  await title(page, "Router");

  await page.goBack();

  await expect(heading).toBeAttached();
  await expect(panel(page).getByRole("list", { name: "Selected connections" })).toHaveCount(0);
});

test("a marked connection searched for again, after its line was selected by hand, is a step", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, NAMED);
  await find(page, "zulu");
  await expect(marked(page)).toBeFocused();
  await card(page, "Database").click();
  await title(page, "Database");
  const line = page.getByRole("group", { name: /^10 connections from 10 more to Web app/ });
  await line.focus();
  await page.keyboard.press("Enter");
  const rows = panel(page).getByRole("list", { name: "Selected connections" });
  await expect(rows).toBeVisible();
  await expect(marked(page)).toHaveCount(0);

  await find(page, "zulu");
  await expect(marked(page)).toContainText("Client 29");
  await page.goBack();

  await expect(rows).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
});

test("the panel's scroll is not moved to the marked row on coming back from the chat", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, NAMED);
  await find(page, "zulu");
  await expect(marked(page)).toBeFocused();
  await find(page, "Router");
  await title(page, "Router");
  await page.goBack();
  await expect(marked(page)).toContainText("Client 29");
  // Away from the marked row, which is at the bottom.
  await body(page).evaluate((it) => (it.scrollTop = 0));
  const tab = (name: string) => panel(page).getByRole("tab", { name }).click();

  await tab("Chat");
  await tab("Details");
  await expect(marked(page)).toContainText("Client 29");
  await page.waitForTimeout(300);

  expect(await scrolled(page)).toBe(0);
});
