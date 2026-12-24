import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, connection, ID, node, openRack, RACK } from "./rack.ts";

const LONG = "a shelf in the far corner of the cellar, behind the boiler and the paint, under the stairs, labelled quince";

/** The rack, with things to find that are not names. */
const MODEL: Operation[] = [
  ...RACK,
  { op: "updateNode", id: ID.database, properties: { address: { kind: "text", value: "10.0.0.7" } } },
  { op: "updateNode", id: ID.router, set: { type: "gateway", description: LONG } },
  {
    op: "addEdge",
    edge: {
      id: randomUUID(),
      sourceId: ID.switch,
      targetId: ID.database,
      type: "copper",
      name: "patch",
      color: null,
      pattern: null,
      properties: { colour: { kind: "text", value: "Crème" } },
    },
  },
];

const dialog = (page: Page) => page.getByRole("dialog", { name: "Search" });
const field = (page: Page) => dialog(page).getByRole("combobox", { name: "Search the model" });
const results = (page: Page) => dialog(page).getByRole("option");
const found = (page: Page) => dialog(page).getByRole("status");

async function search(page: Page, text: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(text);
}

test("a node deep down is found by a property, and chosen by keyboard is selected and in view", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);

  await search(page, "0.7");

  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("Database");
  await expect(results(page)).toContainText("in Rack / Server");
  await expect(results(page)).toContainText("address: 10.0.0.7");
  await expect(results(page).locator("mark")).toHaveText("0.7");
  await expect(found(page)).toHaveText("1 found");
  await expectAccessible(page);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/models/${model}/${ID.server}$`));
  await expect(dialog(page)).toBeHidden();
  const database = card(page, "Database");
  await expect(database).toHaveClass(/selected/);
  await expect(database).toBeInViewport();
  await expect(database).toBeFocused();
});

test("a result further down the list is reached with the arrows", async ({ page, seed }) => {
  await openRack(page, seed, ID.server, MODEL);

  // The names that start with it, in order: Rack, the connection "reads", Router.
  await search(page, "r");
  await expect(results(page).first()).toContainText("Rack");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/models\/[^/]+$/);
  await expect(card(page, "Router, gateway")).toHaveClass(/selected/);
});

test("a result in the layer on screen is selected and brought into view", async ({ page, seed }) => {
  await openRack(page, seed, undefined, [...MODEL, node(randomUUID(), "Far away", 4000, 3000)]);
  await expect(card(page, "Laptop")).toBeInViewport();
  await page.mouse.move(300, 300);
  await page.mouse.wheel(3000, 2000);

  await search(page, "laptop");
  await page.keyboard.press("Enter");

  await expect(card(page, "Laptop")).toHaveClass(/selected/);
  await expect(card(page, "Laptop")).toBeInViewport();
});

test("a connection is found, and chosen is selected where it is drawn on its own", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await search(page, "creme");
  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("patch");
  await expect(results(page)).toContainText("From Switch in Rack To Database in Rack / Server");
  await expect(results(page)).toContainText("colour: Crème");
  await page.keyboard.press("Enter");

  await expect(connection(page, "Switch to Database inside Server: patch")).toHaveClass(/selected/);
  await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toHaveValue("patch");
});

test("no result says so", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await search(page, "walrus");

  await expect(results(page)).toHaveCount(0);
  await expect(found(page)).toHaveText("Nothing found");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
});

test("before anything is typed it says what is searched, and it starts empty each time", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await page.getByRole("button", { name: "Search" }).click();

  await expect(field(page)).toBeFocused();
  await expect(dialog(page)).toContainText("names, types, descriptions and properties");
  await expect(results(page)).toHaveCount(0);
  await expect(found(page)).toHaveText("");
  await expectAccessible(page);
  await page.keyboard.type("rack");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.keyboard.press("/");
  await expect(field(page)).toHaveValue("");
});

test("at most 50 are listed, with how many more there are", async ({ page, seed }) => {
  const disks = Array.from({ length: 62 }, (_, n) => node(randomUUID(), `Disk ${n}`, (n % 8) * 240, Math.floor(n / 8) * 120));
  await openRack(page, seed, undefined, disks);

  await search(page, "disk");

  await expect(results(page)).toHaveCount(50);
  await expect(found(page)).toHaveText("50 listed, 12 more. Type more to narrow them down.");
});

test("a match far along a long value or name is in view", async ({ page, seed }) => {
  const long = node(randomUUID(), `${"an exceedingly long name ".repeat(5)}damson`, 0, 480);
  await openRack(page, seed, undefined, [...MODEL, long]);

  for (const word of ["quince", "damson"]) {
    await search(page, word);
    await expect(results(page)).toHaveCount(1);
    const mark = (await results(page).locator("mark").boundingBox())!;
    const row = (await results(page).boundingBox())!;
    expect(mark.x).toBeGreaterThanOrEqual(row.x);
    expect(mark.x + mark.width).toBeLessThanOrEqual(row.x + row.width);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
  }
});

test("opened again while it is still fading out, it starts empty", async ({ page, seed }) => {
  await openRack(page, seed);

  await search(page, "rack");
  await page.keyboard.press("Escape");
  await search(page, "web");

  await expect(field(page)).toHaveValue("web");
});

test("Escape puts the focus back where it was", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await card(page, "Router, gateway").click();
  await expect(card(page, "Router, gateway")).toBeFocused();

  await search(page, "rack");
  await page.keyboard.press("Escape");

  await expect(dialog(page)).toBeHidden();
  await expect(card(page, "Router, gateway")).toBeFocused();
});

test("a slash typed in a field is text, and Cmd+K there keeps what was typed", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await card(page, "Laptop").click();
  const description = page.getByRole("complementary").getByRole("textbox", { name: "Description" });
  await description.click();
  await page.keyboard.type("on/off");
  await expect(dialog(page)).toBeHidden();

  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");

  await expect(description).toBeFocused();
  await expect(description).toHaveValue("on/off");
  await expect
    .poll(async () => (await seed.read(model)).nodes.find((each) => each.id === ID.laptop)!.description)
    .toBe("on/off");
});

test("a slash opens it from the canvas and from the panel", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await page.keyboard.press("/");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();

  await card(page, "Laptop").click();
  await page.getByRole("complementary").getByRole("button", { name: "Open" }).focus();
  await page.keyboard.press("/");
  await expect(field(page)).toBeFocused();
});

test("a name being typed on the canvas is kept when search opens", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, MODEL);
  await card(page, "Laptop").click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Notebook");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");

  await expect(card(page, "Notebook")).toBeFocused();
  await expect.poll(async () => (await seed.read(model)).nodes.find((each) => each.id === ID.laptop)!.name).toBe("Notebook");
});

/** Containers one inside the next, then the node in the last. */
function branch(containers: string[], leaf: string): Operation[] {
  const ids = [...containers, leaf].map(() => randomUUID());
  return [...containers, leaf].map((name, level) => node(ids[level]!, name, level * 40, 0, ids[level - 1] ?? null));
}

/** Whether all of the text in a result is on screen, none of it cut off. */
const expectWhole = async (page: Page, text: string) => {
  for (const result of await results(page).all()) {
    const cut = await result.evaluate(
      (row, text) =>
        [...row.querySelectorAll("span")].some(
          (span) => span.textContent.includes(text) && getComputedStyle(span).textOverflow === "ellipsis" && span.scrollWidth > span.clientWidth,
        ),
      text,
    );
    expect(cut).toBe(false);
  }
};

test("things of one name in branches that look alike are told apart by their whole path", async ({ page, seed }) => {
  const operations = ["Rack A", "Rack B"].flatMap((rack) => branch([rack, "Host", "Docker"], "Postgres"));
  await openRack(page, seed, undefined, operations);

  await search(page, "postgres");

  await expect(results(page)).toHaveCount(2);
  await expect(results(page).filter({ hasText: "in Rack A / Host / Docker" })).toHaveCount(1);
  await expect(results(page).filter({ hasText: "in Rack B / Host / Docker" })).toHaveCount(1);
});

test("at 360 px, long names along a path are all there, and each end of a connection", async ({ page, seed }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  const room = "A rather long name for a room that goes on and on";
  const [hall, leftShelf, rightShelf, left, right] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const cable: Operation = {
    op: "addEdge",
    edge: { id: randomUUID(), sourceId: left, targetId: right, type: "", name: "cable", color: null, pattern: null, properties: {} },
  };
  await openRack(page, seed, undefined, [
    node(hall, room, 0, 0),
    node(leftShelf, "Left shelf", 0, 0, hall),
    node(rightShelf, "Right shelf", 240, 0, hall),
    node(left, "Printer", 0, 0, leftShelf),
    node(right, "Printer", 0, 0, rightShelf),
    cable,
  ]);

  await search(page, "printer");
  await expect(results(page)).toHaveCount(2);
  for (const shelf of ["Left shelf", "Right shelf"]) await expectWhole(page, shelf);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();

  await search(page, "cable");
  await expect(results(page)).toContainText(`From Printer in ${room} / Left shelf`);
  await expect(results(page)).toContainText(`To Printer in ${room} / Right shelf`);
  await expectWhole(page, "shelf");
});

test("Enter takes nothing once the highlighted result has been deleted elsewhere", async ({ page, seed }) => {
  const disks = [1, 2, 3].map(() => randomUUID());
  const model = await openRack(page, seed, undefined, [...RACK, ...disks.map((id, n) => node(id, `Disk ${n + 1}`, n * 240, 400))]);
  await search(page, "disk");
  await page.keyboard.press("ArrowDown");
  const second = results(page).filter({ hasText: "Disk 2" });
  await expect(second).toHaveAttribute("data-highlighted");

  await seed.change(model, [{ op: "removeNode", id: disks[1]! }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(second).toHaveCount(0);

  await expect(page.locator("[role=option][data-highlighted]")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  // Chosen again, by an arrow.
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("[role=option][data-highlighted]")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(card(page, "Disk 1")).toHaveClass(/selected/);
});

test("the highlight stays on its thing when another tab adds one before it", async ({ page, seed }) => {
  const model = await openRack(page, seed, undefined, [node(randomUUID(), "zz b", 0, 0), node(randomUUID(), "zz c", 0, 120)]);
  await search(page, "zz");
  await page.keyboard.press("ArrowDown");
  const highlighted = dialog(page).locator("[role=option][data-highlighted]");
  await expect(highlighted).toContainText("zz c");

  await seed.change(model, [node(randomUUID(), "zz a", 0, 240)]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(results(page)).toHaveCount(3);
  await expect(highlighted).toContainText("zz c");
  await page.keyboard.press("Enter");
  await expect(card(page, "zz c")).toHaveClass(/selected/);
});

test("Cmd+K and Ctrl+K never reach the browser, also from a dialog or a menu", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);
  await page.evaluate(() => {
    const log: boolean[] = [];
    (window as unknown as { kept: boolean[] }).kept = log;
    // Listening on the way down and looking afterwards, so that nothing on the way can hide the key.
    window.addEventListener("keydown", (event) => event.key === "k" && setTimeout(() => log.push(event.defaultPrevented)), true);
  });
  const kept = () => page.evaluate(() => (window as unknown as { kept: boolean[] }).kept);

  await search(page, "r");
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Meta+k");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await card(page, "Laptop").click({ button: "right" });
  await page.keyboard.press("Control+k");

  await expect.poll(kept).toEqual([true, true, true, true]);
  await expect(dialog(page)).toBeHidden();
});

test("in a short, wide window the list gives way, and the count stays in sight", async ({ page, seed }) => {
  await page.setViewportSize({ width: 700, height: 330 });
  await openRack(page, seed, undefined, MODEL);

  await search(page, "r");

  await expect(found(page)).toBeInViewport({ ratio: 1 });
  const body = dialog(page).locator('[data-slot="dialog-body"]');
  expect(await body.evaluate((each) => each.scrollHeight - each.clientHeight)).toBeLessThanOrEqual(0);
});

test("the field says what is searched to a screen reader", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await search(page, "");
  await expect(field(page)).toHaveAccessibleDescription(/names, types, descriptions and properties/);
  await page.keyboard.type("r");
  await expect(field(page)).toHaveAccessibleDescription(/names, types, descriptions and properties/);
});

test("a connection without a name is headed by its ends, with a line for where they are", async ({ page, seed }) => {
  const plain = (sourceId: string, targetId: string): Operation => ({
    op: "addEdge",
    edge: { id: randomUUID(), sourceId, targetId, type: "zigbee", name: "", color: null, pattern: null, properties: {} },
  });
  await openRack(page, seed, undefined, [...RACK, plain(ID.laptop, ID.router), plain(ID.router, ID.web)]);

  await search(page, "zigbee");

  const together = results(page).filter({ hasText: "Laptop to Router" });
  await expect(together).toHaveCount(1);
  await expect(together).toContainText("at the top");
  await expect(together).not.toContainText("From");
  const apart = results(page).filter({ hasText: "Router to Web app" });
  await expect(apart).toContainText("From Router at the top");
  await expect(apart).toContainText("To Web app in Rack / Server");
  await expect(results(page).filter({ hasText: "unnamed connection" })).toHaveCount(0);
});

test("what a result is shows as a box or an arrow, and never as something to tick", async ({ page, seed }) => {
  await openRack(page, seed, undefined, MODEL);

  await search(page, "patch");
  await expect(results(page).locator("svg")).toHaveClass(/lucide-arrow-right/);
  await field(page).fill("Database");

  // An empty square before a name reads as a checkbox.
  await expect(results(page).first().locator("svg")).toHaveClass(/lucide-box/);
});
