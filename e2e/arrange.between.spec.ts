// What becomes of the preview of an arrangement when something else comes in between: leaving, a proposal from the chat,
// changes from elsewhere, a message's button and a failure.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { arrange, bar, button, canvasCard, cancel, ID, INSIDE, keep, LAYER, layout, note, OFFICE, open, places, saved, shown, still, view } from "./arranging.ts";
import { ask, field, open as openWorkshop } from "./chatting.ts";
import { atRest, expect, test, zoomToFit } from "./fixtures.ts";
import type { Language } from "./language.ts";
import { card, edge, node, openRack } from "./rack.ts";

const PROPOSED = "The chat made a proposal, so the preview was closed.";
const TOO_FEW = "This layer has fewer than two cards now, so the preview was closed.";
const FAILED = "The layout could not be worked out.";
const AGAIN = `${FAILED} Reload the page if this keeps happening.`;

/** Has the page look again for what has changed elsewhere, as coming back to its window does. */
const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/** That no two cards of the canvas lie on each other. */
async function expectApart(page: Page): Promise<void> {
  const boxes = await page.locator(".react-flow__node").evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON() as DOMRect));
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, JSON.stringify([a, b])).toBe(true);
    }
  }
}

/** Moves the view by hand, so that it is one that neither a fit nor the opening of a layer would give. */
async function pan(page: Page, dx: number, dy: number): Promise<void> {
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  const from = { x: pane.x + 20, y: pane.y + pane.height - 20 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
  await still(page);
}

/** A node of its own, to be proposed at the top of the chat's model. */
const BOX = [{ do: "add_node", as: "new:box", inside: null, name: "Backup box", x: 0, y: 240 }];
const proposes = (language: Language) =>
  language.says([{ call: "propose_changes", input: { changes: BOX } }], [{ text: "Proposed." }]);
const ghosts = (page: Page) => page.locator(".react-flow__node-ghost");

test("a proposal from the chat ends the preview, says why, and is drawn over the saved places", async ({ page, seed, language }) => {
  const model = await openWorkshop(page, seed);
  const drawn = await places(page);
  await arrange(page);
  await page.keyboard.press("a");
  await expect(field(page)).toBeFocused();
  proposes(language);

  await ask(page, "Add a backup box.");

  await expect(page.getByText(PROPOSED)).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await expect(note(page)).toBeHidden();
  await expect(ghosts(page)).toHaveCount(1);
  await expect.poll(() => places(page)).toMatchObject(drawn);
  // Whoever is at the chat stays there.
  await expect(field(page)).toBeFocused();
  expect((await seed.read(model)).revision).toBe(1);
});

test("a proposal made in another tab ends the preview, and the focus goes back where it was", async ({ page, seed, language }) => {
  await openWorkshop(page, seed);
  await canvasCard(page, "Router").focus();
  const drawn = await places(page);
  await arrange(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.locator(".react-flow__node")).toHaveCount(2);
  await expect(other.getByRole("button", { name: "Chat", exact: true })).toBeVisible();
  proposes(language);

  await other.keyboard.press("a");
  await ask(other, "Add a backup box.");

  await expect(page.getByText(PROPOSED)).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await expect(ghosts(page)).toHaveCount(1);
  await expect.poll(() => places(page)).toMatchObject(drawn);
  await expect(canvasCard(page, "Router")).toBeFocused();
});

test("changes from elsewhere have the layout worked out again, without moving the view", async ({ page, seed }) => {
  const model = await open(page, seed);
  await arrange(page);
  await layout(page, "Grid").click();
  await shown(page);
  const looked = await view(page);
  const added = randomUUID();

  /** Makes a change from elsewhere, and waits for it to be there and laid out. */
  async function changed(operations: Operation[], there: () => Promise<void>): Promise<void> {
    const before = await places(page);
    await seed.change(model, operations);
    await refresh(page);
    await there();
    await expect.poll(() => places(page)).not.toEqual(before);
    await shown(page);
    await expectApart(page);
    expect(await view(page)).toBe(looked);
    await expect(layout(page, "Grid")).toBeChecked();
  }

  // Saved on top of another card, which the layout does not leave it on.
  await changed([node(added, "Router", 0, 0, OFFICE)], () => expect(card(page, "Router")).toBeVisible());
  // Moved far up and left, which takes the arrangement's corner with it.
  await changed([{ op: "updateNode", id: INSIDE.files, set: { x: -800, y: -400 } }], async () => {});
  await changed([{ op: "updateNode", id: INSIDE.files, set: { name: "Zip files" } }], () => expect(card(page, "Zip files")).toBeVisible());
  await changed([{ op: "removeNode", id: INSIDE.gateway }], () => expect(card(page, "Gateway")).toHaveCount(0));

  // What a preview started now would show.
  const followed = await places(page);
  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeHidden();
  await arrange(page);
  await layout(page, "Grid").click();
  await shown(page);
  expect(await places(page)).toEqual(followed);
});

test("when one card is left the preview ends and says why", async ({ page, seed }) => {
  const model = await open(page, seed);
  await canvasCard(page, "Mail").focus();
  await arrange(page);
  const all = [INSIDE.gateway, INSIDE.switch, INSIDE.files, INSIDE.printer, INSIDE.scanner];

  await seed.change(model, all.map((id): Operation => ({ op: "removeNode", id })));
  await refresh(page);

  await expect(page.getByText(TOO_FEW)).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await expect(note(page)).toBeHidden();
  await expect(canvasCard(page, "Mail")).toBeFocused();
  await expect(button(page)).toHaveAttribute("aria-disabled", "true");
});

test("a layer deleted elsewhere ends the preview with no more to say than that it is gone", async ({ page, seed }) => {
  const model = await open(page, seed);
  await arrange(page);

  await seed.change(model, [{ op: "removeNode", id: OFFICE }]);
  await refresh(page);

  await expect(page.getByText("“Office” is no longer there")).toBeVisible();
  await expect(bar(page)).toBeHidden();
  expect(await page.getByText(TOO_FEW).count()).toBe(0);
});

test("hiding a type of connection has the layout worked out again", async ({ page, seed }) => {
  const operations = LAYER.map((each) => (each.op === "addEdge" && each.edge.name === "uplink" ? { ...each, edge: { ...each.edge, type: "cable" } } : each));
  await open(page, seed, operations);
  await arrange(page);
  const [before, looked] = [await places(page), await view(page)];

  await page.getByRole("button", { name: "Connections" }).click();
  await page.getByRole("checkbox", { name: "cable" }).click();

  await expect.poll(() => places(page)).not.toEqual(before);
  await shown(page);
  expect(await view(page)).toBe(looked);
  await expect(layout(page, "Suggested")).toBeChecked();
});

test("a layout that can no longer be had gives way to Suggested", async ({ page, seed }) => {
  await open(page, seed);
  await arrange(page);
  await layout(page, "Radial").click();
  await shown(page);
  const radial = await places(page);
  // Away from where a fit would have it.
  await pan(page, 120, -80);
  const panned = await view(page);

  // Every connection is of no type, so none is left between the cards.
  await page.getByRole("button", { name: "Connections" }).click();
  await page.getByRole("checkbox", { name: "No type" }).click();

  await expect(layout(page, "Radial")).toBeDisabled();
  await expect(layout(page, "Suggested")).toBeChecked();
  await expect(note(page)).toHaveText("Preview - nothing is saved yet: Suggested");
  await expect.poll(() => places(page)).not.toEqual(radial);
  await shown(page);
  // Everything has moved, so the view is fitted to it, as when a layout is chosen.
  const fitted = await view(page);
  expect(fitted).not.toBe(panned);
  await zoomToFit(page);
  await still(page);
  expect(await view(page)).toBe(fitted);
  // The keyboard comes back into the group at the one that is chosen.
  await page.keyboard.press("Escape");
  await keep(page).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(layout(page, "Suggested")).toBeFocused();

  await page.getByRole("button", { name: /^Connections/ }).click();
  await page.getByRole("button", { name: "Show all" }).last().click();
  await expect(layout(page, "Radial")).toBeEnabled();
  await expect(layout(page, "Suggested")).toBeChecked();
});

/** Opens the model at the top and goes into Office, so that there is a step to go back to. */
async function enter(page: Page, seed: Parameters<typeof open>[1]): Promise<string> {
  const model = await openRack(page, seed, undefined, LAYER);
  await card(page, "Office, 6 inside").focus();
  await page.keyboard.press("o");
  await expect(card(page, "Gateway")).toBeVisible();
  await still(page);
  return model;
}

for (const [way, leave, back] of [
  ["U", (page: Page) => page.keyboard.press("u"), (page: Page) => page.goBack()],
  ["a breadcrumb", (page: Page) => page.getByRole("navigation", { name: "Breadcrumbs" }).getByRole("link", { name: "Home" }).click(), (page: Page) => page.goBack()],
  ["Back", (page: Page) => page.goBack(), (page: Page) => page.goForward()],
] as const) {
  test(`${way} ends the preview with nothing saved, and the layer's view is kept as it was before it`, async ({ page, seed }) => {
    const model = await enter(page, seed);
    await pan(page, 40, -60);
    const before = await saved(seed, model);
    const [drawn, looked] = [await places(page), await view(page)];
    await arrange(page);
    expect(await view(page)).not.toBe(looked);

    await leave(page);

    await expect(card(page, "Office, 6 inside")).toBeVisible();
    await expect(bar(page)).toBeHidden();
    await expect(note(page)).toBeHidden();
    await back(page);
    await expect(card(page, "Gateway")).toBeVisible();
    await still(page);
    await expect.poll(() => view(page)).toBe(looked);
    expect(await places(page)).toEqual(drawn);
    await expect(bar(page)).toBeHidden();
    expect(await saved(seed, model)).toEqual(before);
  });
}

/** Goes by search to what is found first for the text. */
async function search(page: Page, text: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill(text);
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
}

test("Back and Forward within a layer end the preview, and keep the views from before it", async ({ page, seed }) => {
  const model = await open(page, seed);
  await still(page);
  const first = await view(page);
  await search(page, "Files");
  await expect(canvasCard(page, "Files")).toHaveClass(/selected/);
  await pan(page, 40, -60);
  const [drawn, second] = [await places(page), await view(page)];
  await arrange(page);

  await page.goBack();

  await expect(bar(page)).toBeHidden();
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  await expect.poll(() => places(page)).toEqual(drawn);
  await expect.poll(() => view(page)).toBe(first);
  await page.goForward();
  await expect(canvasCard(page, "Files")).toHaveClass(/selected/);
  await expect.poll(() => view(page)).toBe(second);
  expect((await saved(seed, model)).revision).toBe(1);
});

for (const [what, text, chosen] of [
  ["a node", "Mail", (page: Page) => canvasCard(page, "Mail")],
  ["a connection", "uplink", (page: Page) => page.getByRole("group", { name: "Connection from Gateway to Switch" })],
] as const) {
  test(`going by search to ${what} in this layer cancels the preview and then goes`, async ({ page, seed }) => {
    const model = await open(page, seed);
    await still(page);
    const [drawn, looked] = [await places(page), await view(page)];
    await arrange(page);

    await search(page, text);

    await expect(bar(page)).toBeHidden();
    await expect(chosen(page)).toHaveClass(/selected/);
    await expect(chosen(page)).toBeFocused();
    await expect.poll(() => places(page)).toMatchObject(drawn);
    expect((await saved(seed, model)).revision).toBe(1);
    // The step that was left has the view from before the preview.
    await page.goBack();
    await expect(chosen(page)).not.toHaveClass(/selected/);
    await expect.poll(() => view(page)).toBe(looked);
  });
}

/** The button of a message, which the pointer is held over so that the message does not go by itself meanwhile. */
async function offered(page: Page, name: string) {
  const offer = page.locator("[data-toast]").getByRole("button", { name, exact: true });
  await offer.hover();
  return offer;
}

test("Undo on “Deleted …” ends the preview and brings it back", async ({ page, seed }) => {
  const model = await open(page, seed);
  await canvasCard(page, "Scanner").click();
  await page.keyboard.press("Delete");
  await expect(card(page, "Scanner")).toHaveCount(0);
  await offered(page, "Undo");
  await arrange(page);

  await (await offered(page, "Undo")).click();

  await expect(bar(page)).toBeHidden();
  await expect(card(page, "Scanner")).toBeFocused();
  await expect.poll(async () => Object.keys((await saved(seed, model)).places)).toContain("Scanner");
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(3);
});

test("“Go there” on a message ends the preview and goes", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").click();
  await page.keyboard.press("m");
  await page.getByRole("option", { name: /^Files/ }).click();
  await offered(page, "Go there");
  await arrange(page);

  await (await offered(page, "Go there")).click();

  await expect(bar(page)).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${INSIDE.files}$`));
  await expect(canvasCard(page, "Mail")).toHaveClass(/selected/);
});

test("“Show where it is” on a message ends the preview and shows it", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Cloud").focus();
  await page.keyboard.press("Delete");
  await offered(page, "Show where it is");
  await arrange(page);

  await (await offered(page, "Show where it is")).click();

  await expect(bar(page)).toBeHidden();
  await expect(card(page, "Office, 6 inside")).toBeVisible();
  await expect(canvasCard(page, "Cloud")).toHaveClass(/selected/);
});

test("“Connect to…” on a message ends the preview and asks what to connect to", async ({ page, seed }) => {
  const [tray, sink, bin] = [randomUUID(), randomUUID(), randomUUID()];
  // More than the layer draws cards for, so that there is a card for the rest, which takes no connection.
  const feeds = Array.from({ length: 13 }, (_, n) => ({ id: randomUUID(), n }));
  await openRack(page, seed, tray, [
    node(tray, "Tray", 0, 0),
    node(sink, "Sink", 0, 0, tray),
    node(bin, "Bin", 0, 240, tray),
    ...feeds.flatMap(({ id, n }) => [node(id, `Feed ${String(n + 1).padStart(2, "0")}`, 800, n * 100), edge(id, sink)]),
  ]);
  await zoomToFit(page);
  await card(page, "Sink").hover();
  const from = (await card(page, "Sink").locator('.react-flow__handle[data-handleid="bottom"]').boundingBox())!;
  const to = (await card(page, "2 more, outside Tray").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await offered(page, "Connect to…");
  await arrange(page);

  await (await offered(page, "Connect to…")).click();

  await expect(bar(page)).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Connect to…" })).toContainText("A connection from Sink.");
});

test("a reload during a preview shows the saved places", async ({ page, seed }) => {
  const model = await open(page, seed);
  const drawn = await places(page);
  await arrange(page);
  await layout(page, "Grid").click();
  await shown(page);

  await page.reload();

  await expect(card(page, "Gateway")).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  expect(await places(page)).toEqual(drawn);
  expect((await saved(seed, model)).revision).toBe(1);
});

/** Says of the engine that it cannot be had, which the browser says too. */
async function breakEngine(page: Page, problems: { allow(pattern: RegExp): void }): Promise<void> {
  problems.allow(/Failed to load resource/);
  await page.context().route("**/layoutWorker-*.js", (route) => route.abort("connectionreset"));
}
const mendEngine = (page: Page) => page.context().unroute("**/layoutWorker-*.js");

const state = (page: Page) => bar(page).getByRole("status");
const again = (page: Page) => bar(page).getByRole("button", { name: "Try again" });

test("an engine that cannot be loaded leaves the cards, says so once, and can be tried again", async ({ page, seed, problems }) => {
  const model = await open(page, seed);
  await breakEngine(page, problems);
  const drawn = await places(page);

  await page.keyboard.press("l");

  // By the bar alone, where it is read out as it appears.
  await expect(state(page)).toHaveText(FAILED);
  await expect(again(page)).toBeVisible();
  await expect(page.getByText(FAILED)).toHaveCount(1);
  await expect(page.locator("[data-toast]")).toHaveCount(0);
  await expect(keep(page)).toBeDisabled();
  expect(await places(page)).toEqual(drawn);

  // Grid does not need the engine.
  await layout(page, "Grid").click();
  await expect(state(page)).toHaveText("");
  await expect(again(page)).toHaveCount(0);
  await shown(page);
  const grid = await places(page);
  expect(grid).not.toEqual(drawn);

  // What fails after another is shown leaves that one on screen. Grid needs no engine, so this is the second failure of
  // it in a row, which says how to get out.
  await layout(page, "Suggested").click();
  await expect(state(page)).toHaveText(AGAIN);
  await expect(keep(page)).toBeDisabled();
  expect(await places(page)).toEqual(grid);

  await mendEngine(page);
  await again(page).click();

  await expect(state(page)).toHaveText("");
  await expect(layout(page, "Suggested")).toBeFocused();
  await shown(page);
  expect(await places(page)).not.toEqual(grid);
  expect((await saved(seed, model)).revision).toBe(1);
});

test("choosing the layout that failed tries it again", async ({ page, seed, problems }) => {
  await open(page, seed);
  await breakEngine(page, problems);
  await page.keyboard.press("l");
  await expect(state(page)).toHaveText(FAILED);
  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeHidden();
  await page.keyboard.press("l");
  // In a row also over two previews.
  await expect(state(page)).toHaveText(AGAIN);

  await mendEngine(page);
  await layout(page, "Suggested").click();

  await expect(state(page)).toHaveText("");
  await shown(page);
});

test("a failure is said for as long as it holds", async ({ page, seed, problems }) => {
  await page.clock.install();
  await open(page, seed);
  await breakEngine(page, problems);
  await page.keyboard.press("l");
  await expect(state(page)).toHaveText(FAILED);

  await page.clock.fastForward(60_000);

  await expect(state(page)).toHaveText(FAILED);
  await expect(again(page)).toBeVisible();
});

test("a preview that ends by itself while “Try again” has the keyboard gives it back", async ({ page, seed, language, problems }) => {
  await openWorkshop(page, seed);
  await canvasCard(page, "Router").focus();
  await breakEngine(page, problems);
  await page.keyboard.press("l");
  await again(page).focus();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByRole("button", { name: "Chat", exact: true })).toBeVisible();
  proposes(language);

  await other.keyboard.press("a");
  await ask(other, "Add a backup box.");

  await expect(page.getByText(PROPOSED)).toBeVisible();
  await expect(canvasCard(page, "Router")).toBeFocused();
});

test("when a new try takes “Try again” away, the keyboard goes to the chosen layout", async ({ page, seed, problems }) => {
  const model = await open(page, seed);
  await breakEngine(page, problems);
  await page.keyboard.press("l");
  await again(page).focus();

  await mendEngine(page);
  await seed.change(model, [{ op: "updateNode", id: INSIDE.files, set: { x: -800, y: -400 } }]);
  await refresh(page);

  await expect(again(page)).toHaveCount(0);
  await expect(layout(page, "Suggested")).toBeFocused();
});

test("closing the list of keys, opened from a “Try again” that has gone since, goes to the chosen layout", async ({ page, seed, problems }) => {
  const model = await open(page, seed);
  await breakEngine(page, problems);
  await page.keyboard.press("l");
  await again(page).focus();
  await page.keyboard.press("?");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys).toBeVisible();

  await mendEngine(page);
  await seed.change(model, [{ op: "updateNode", id: INSIDE.files, set: { x: -800, y: -400 } }]);
  await refresh(page);
  await expect(again(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await expect(keys).toHaveCount(0);
  await expect(layout(page, "Suggested")).toBeFocused();
});

for (const [what, opened, dialog] of [
  ["the list of keys", "?", "Keyboard shortcuts"],
  ["search", "ControlOrMeta+k", "Search"],
] as const) {
  test(`closing ${what} after a proposal ended the preview under it goes back to where the keyboard was before`, async ({ page, seed, language }) => {
    await openWorkshop(page, seed);
    await canvasCard(page, "Router").focus();
    await arrange(page);
    await page.keyboard.press(opened);
    await expect(page.getByRole("dialog", { name: dialog })).toBeVisible();
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(other.getByRole("button", { name: "Chat", exact: true })).toBeVisible();
    proposes(language);
    await other.keyboard.press("a");
    await ask(other, "Add a backup box.");
    await expect(page.getByText(PROPOSED)).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(canvasCard(page, "Router")).toBeFocused();
  });
}

test("cancelling gives a connection the keyboard back, while the cards are still sliding", async ({ page, seed }) => {
  await open(page, seed);
  const line = page.getByRole("group", { name: "Connection from Gateway to Switch" });
  await line.focus();
  await still(page);
  await arrange(page);

  await page.keyboard.press("Escape");

  await expect(bar(page)).toBeHidden();
  await expect(line).toBeFocused();
});

/** Where the middle of it is, for the pointer to go on pressing when what was there has gone. */
async function middleOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Clicks an empty place of the canvas, as anyone has at some time. */
async function clickCanvas(page: Page): Promise<void> {
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  await page.mouse.click(pane.x + 20, pane.y + 60);
}

const nameOnCard = (page: Page) => page.locator(".react-flow__node input");

test("a double click on “Undo” that ends the preview adds no node", async ({ page, seed }) => {
  const model = await open(page, seed);
  await clickCanvas(page);
  await canvasCard(page, "Scanner").click();
  await page.keyboard.press("Delete");
  await offered(page, "Undo");
  await arrange(page);
  const undo = await offered(page, "Undo");
  await atRest(page);
  const at = await middleOf(undo);

  await page.mouse.dblclick(at.x, at.y);

  await expect(bar(page)).toBeHidden();
  await expect(card(page, "Scanner")).toBeVisible();
  await expect(nameOnCard(page)).toHaveCount(0);
  await expect(card(page, "New node")).toHaveCount(0);
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(3);
});

for (const [name, button_, revision] of [
  ["Cancel", cancel, 1],
  ["Keep", keep, 2],
] as const) {
  test(`a double click on ${name} adds no node`, async ({ page, seed }) => {
    const model = await open(page, seed);
    await clickCanvas(page);
    await arrange(page);
    const at = await middleOf(button_(page));

    await page.mouse.dblclick(at.x, at.y);

    await expect(bar(page)).toBeHidden();
    await expect(nameOnCard(page)).toHaveCount(0);
    await expect(card(page, "New node")).toHaveCount(0);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    expect((await saved(seed, model)).revision).toBe(revision);
    // A double click that is the canvas's own still adds one.
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    // Away from the bottom left, where messages are.
    await page.mouse.dblclick(pane.x + 20, pane.y + 30);
    await expect(nameOnCard(page)).toBeFocused();
  });
}

test("a preview started and cancelled while the view is still on its way back leaves the view as it was", async ({ page, seed }) => {
  await open(page, seed);
  await pan(page, 40, -60);
  const looked = await view(page);
  await arrange(page);

  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await page.keyboard.press("Escape");

  await expect(bar(page)).toBeHidden();
  await still(page);
  expect(await view(page)).toBe(looked);
});

test("leaving while the view is on its way back keeps the view from before the preview", async ({ page, seed }) => {
  await enter(page, seed);
  await pan(page, 40, -60);
  const looked = await view(page);
  await arrange(page);

  await page.keyboard.press("Escape");
  await page.keyboard.press("u");
  await expect(card(page, "Office, 6 inside")).toBeVisible();
  await page.goBack();

  await expect(card(page, "Gateway")).toBeVisible();
  await still(page);
  await expect.poll(() => view(page)).toBe(looked);
});

test("leaving while the view is on its way back from a preview that was closed keeps the view too", async ({ page, seed }) => {
  const model = await enter(page, seed);
  await pan(page, 40, -60);
  const looked = await view(page);
  await arrange(page);
  const all = [INSIDE.gateway, INSIDE.switch, INSIDE.files, INSIDE.printer, INSIDE.scanner];

  await seed.change(model, all.map((id): Operation => ({ op: "removeNode", id })));
  await refresh(page);
  await bar(page).waitFor({ state: "detached" });
  await page.keyboard.press("u");
  await expect(card(page, "Office, 1 inside")).toBeVisible();
  await page.goBack();

  await expect(card(page, "Mail")).toBeVisible();
  await still(page);
  await expect.poll(() => view(page)).toBe(looked);
});

test("“Go there” and “Show where it is” end the preview also when what they lead to is gone", async ({ page, seed }) => {
  const model = await open(page, seed);
  await canvasCard(page, "Mail").click();
  await page.keyboard.press("m");
  await page.getByRole("option", { name: /^Files/ }).click();
  await offered(page, "Go there");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await seed.change(model, [{ op: "removeNode", id: INSIDE.mail }]);
  await refresh(page);
  await expect(canvasCard(page, "Files")).toContainText("Files");
  await expect(page.getByRole("group", { name: "Files", exact: true })).toBeVisible();
  await arrange(page);

  await (await offered(page, "Go there")).click();

  await expect(page.getByText("It is no longer there.")).toBeVisible();
  await expect(bar(page)).toBeHidden();

  await canvasCard(page, "Cloud").focus();
  await page.keyboard.press("Delete");
  await offered(page, "Show where it is");
  await seed.change(model, [{ op: "removeNode", id: ID.cloud }]);
  await refresh(page);
  await expect(canvasCard(page, "Cloud")).toHaveCount(0);
  await arrange(page);

  await (await offered(page, "Show where it is")).click();

  await expect(bar(page)).toBeHidden();
});
