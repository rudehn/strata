// What a card shows of its node's description: whole lines only, as many as its height holds, and the panel's switch
// that makes it as tall as they need.
import { randomUUID } from "node:crypto";
import type { GraphNode, Operation } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { ask, chatButton, short } from "./chatting.ts";
import { atRest, expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import type { Seeding } from "./rack.ts";

const LONG = "Takes every request from outside, checks who is asking and passes it on.\nWrites a line to the log for each one, and keeps those for a month before they are thrown away. Nothing else reaches the store.";
const NAME = "The gateway that answers everything from outside";

const node = (part: Partial<GraphNode> & { name: string }): GraphNode => ({
  id: randomUUID(), parentId: null, type: "service", description: "", properties: {}, x: 0, y: 0, width: 184, height: 64,
  ...part,
});
const add = (each: GraphNode): Operation => ({ op: "addNode", node: each });

async function open(page: Page, seed: Seeding, nodes: GraphNode[]): Promise<string> {
  const { id } = await seed.model("Cards");
  await seed.change(id, nodes.map(add));
  await page.goto(`/models/${id}`);
  await expect(card(page, nodes[0]!)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return id;
}

const card = (page: Page, { id }: GraphNode) => page.locator(`.react-flow__node[data-id="${id}"]`);
const shown = (page: Page, each: GraphNode) => card(page, each).locator("[data-description]");
const panel = (page: Page) => page.getByRole("complementary");
const toggle = (page: Page) => panel(page).getByRole("switch", { name: "Description on the card" });
const stored = async (seed: Seeding, id: string, { id: nodeId }: GraphNode) => {
  const { x, y, width, height } = (await seed.read(id)).nodes.find((each) => each.id === nodeId)!;
  return { x, y, width, height };
};

/** As laid out, which the zoom does not change. */
const layout = (locator: Locator) =>
  locator.evaluate((element) => {
    const own = element as HTMLElement;
    const cardOf = own.closest<HTMLElement>(".strata-card")!;
    return {
      height: own.offsetHeight,
      /** Whether there is more than is shown. */
      cut: own.scrollHeight > own.clientHeight,
      // Inside the card's border, both of them.
      above: (cardOf.firstElementChild as HTMLElement).offsetTop - cardOf.clientTop,
      below: cardOf.clientHeight - (own.offsetTop - cardOf.clientTop) - own.offsetHeight,
    };
  });

/** Pixels of the card and a little around it. */
async function picture(page: Page, each: GraphNode): Promise<Buffer> {
  await atRest(page);
  const box = (await card(page, each).boundingBox())!;
  const clip = { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 };
  return page.screenshot({ clip, animations: "disabled" });
}

test("a card of the default height looks as it did, pixel for pixel", async ({ page, seed }) => {
  const typed = node({ name: "Gateway" });
  const bare = node({ name: "Bare", type: "", x: 240 });
  const id = await open(page, seed, [typed, bare]);
  const before = [await picture(page, typed), await picture(page, bare)];

  await seed.change(id, [typed, bare].map((each) => ({ op: "updateNode" as const, id: each.id, set: { description: LONG } })));
  await page.reload();
  await expect(card(page, typed)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  expect((await picture(page, typed)).equals(before[0]!)).toBe(true);
  expect((await picture(page, bare)).equals(before[1]!)).toBe(true);
  await expect(page.locator("[data-description]")).toHaveCount(0);
});

test("a card shows as many whole lines as its height holds, and an ellipsis where there is more", async ({ page, seed }) => {
  const heights = [81, 82, 97, 98, 114, 130, 146, 200];
  const nodes = heights.map((height, i) => node({ name: `Card ${i}`, description: LONG, height, x: (i % 4) * 208, y: Math.floor(i / 4) * 240 }));
  await open(page, seed, nodes);
  await expect(shown(page, nodes[0]!)).toHaveCount(0);

  for (const [i, lines] of [0, 1, 1, 2, 3, 4, 5, 8].entries()) {
    if (lines === 0) continue;
    const found = await layout(shown(page, nodes[i]!));
    expect(found.height, `at ${heights[i]}`).toBe(lines * 16);
    // The tallest has room for more than there is to say.
    expect(found.cut).toBe(lines <= 5);
    // Never less room round what is shown than at the sides, and as much above as below.
    expect(found.below).toBeGreaterThanOrEqual(11);
    expect(Math.abs(found.above - found.below)).toBeLessThanOrEqual(1);
  }
});

test("a name of two lines and what is inside keep their room beside the description", async ({ page, seed }) => {
  const long = node({ name: NAME, description: LONG, height: 116 });
  const holder = node({ name: "Holder", type: "", description: LONG, height: 82, x: 240 });
  const inner = node({ name: "Inner", parentId: holder.id });
  await open(page, seed, [long, holder, inner]);

  await expect.poll(async () => (await layout(shown(page, long))).height).toBe(32);
  expect((await layout(shown(page, long))).below).toBeGreaterThanOrEqual(11);
  await expect(card(page, holder).getByRole("button", { name: /inside/ })).toBeVisible();
  expect((await layout(shown(page, holder))).height).toBe(16);
});

test("renaming on a tall card leaves the description where it was, and a longer name takes a line of it", async ({ page, seed }) => {
  const tall = node({ name: "Gateway", description: LONG, width: 232, height: 116 });
  await open(page, seed, [tall]);
  await expect.poll(async () => (await layout(shown(page, tall))).height).toBe(48);
  const top = () => shown(page, tall).evaluate((element) => (element as HTMLElement).offsetTop);
  const before = await top();

  await card(page, tall).click();
  await page.keyboard.press("Enter");
  const field = card(page, tall).getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  expect(await top()).toBe(before);

  await field.fill(NAME);
  await field.press("Enter");
  await expect.poll(async () => (await layout(shown(page, tall))).height).toBe(32);
});

test("the switch makes one card as tall as its description needs, and undo takes that back", async ({ page, seed }) => {
  const short = node({ name: "Gateway", description: "Takes every request from outside and passes it on to the store.", x: 40, y: 80 });
  const long = node({ name: NAME, description: LONG, x: 320, y: 80 });
  const bare = node({ name: "Bare", x: 40, y: 320 });
  const id = await open(page, seed, [short, long, bare]);

  await card(page, short).click();
  await expect(toggle(page)).not.toBeChecked();
  await toggle(page).click();
  await expect(toggle(page)).toBeChecked();
  await expect.poll(() => stored(seed, id, short)).toEqual({ x: 40, y: 80, width: 232, height: 98 });
  expect(await layout(shown(page, short))).toMatchObject({ height: 32, cut: false });
  await expect(card(page, short)).toHaveAccessibleName(`Gateway, service. ${short.description}`);
  await expectAccessible(page, ["region"]);

  await toggle(page).click();
  await expect.poll(() => stored(seed, id, short)).toEqual({ x: 40, y: 80, width: 184, height: 64 });
  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => stored(seed, id, short)).toEqual({ x: 40, y: 80, width: 232, height: 98 });

  // Five lines at most, under a name of two.
  await card(page, long).click();
  await toggle(page).click();
  await expect.poll(() => stored(seed, id, long)).toEqual({ x: 320, y: 80, width: 232, height: 164 });
  expect(await layout(shown(page, long))).toMatchObject({ height: 80, cut: true });

  await card(page, bare).click();
  await expect(toggle(page)).toBeDisabled();
});

test("the switch for several is one change, and leaves those without a description alone", async ({ page, seed }) => {
  const first = node({ name: "Gateway", description: "Takes every request.", x: 0 });
  const second = node({ name: "Store", type: "", description: LONG, x: 280 });
  const bare = node({ name: "Bare", x: 560 });
  const id = await open(page, seed, [first, second, bare]);
  await card(page, first).click();
  await card(page, second).click({ modifiers: ["ControlOrMeta"] });
  await card(page, bare).click({ modifiers: ["ControlOrMeta"] });

  await toggle(page).click();

  await expect.poll(() => stored(seed, id, first)).toMatchObject({ width: 232, height: 82 });
  expect(await stored(seed, id, second)).toMatchObject({ width: 232, height: 130 });
  expect(await stored(seed, id, bare)).toMatchObject({ width: 184, height: 64 });
  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => stored(seed, id, first)).toMatchObject({ width: 184, height: 64 });
  expect(await stored(seed, id, second)).toMatchObject({ width: 184, height: 64 });
});

test("zoomed far out the description is not drawn, and nearer it is laid out the same", async ({ page, seed }) => {
  const near = node({ name: "Gateway", description: LONG, width: 232, height: 114 });
  await open(page, seed, [near, node({ name: "Far off", x: 5000, y: 3000 })]);
  const before = await layout(shown(page, near));
  await expect(shown(page, near)).toHaveCSS("opacity", "1");

  await zoomToFit(page);
  await expect(shown(page, near)).toHaveCSS("opacity", "0");
  expect(await layout(shown(page, near))).toEqual(before);
});

test("a proposed card draws its description by the same rule", async ({ page, seed, language }) => {
  const holder = node({ name: "Rack" });
  const moved = node({ name: "Gateway", description: LONG, parentId: holder.id, width: 232, height: 114 });
  const settings = page.waitForResponse("**/api/settings");
  await open(page, seed, [holder, moved]);
  await settings;
  language.says([{ call: "propose_changes", input: { changes: [{ do: "move_node", node: short(moved.id), inside: null, x: 400, y: 0 }] } }], [{ text: "Moved." }]);

  await chatButton(page).click();
  await ask(page, "Move the gateway out.");

  const ghost = page.locator(".react-flow__node-ghost");
  await expect(ghost).toHaveAccessibleName(`Gateway, service, where it is proposed to move. ${LONG.replace("\n", " ")}`);
  const description = ghost.locator("[data-description]");
  await expect.poll(async () => (await layout(description)).height).toBe(48);
  expect(await layout(description)).toMatchObject({ cut: true });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the switch is there to be tapped and the card shows its description", async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    const each = node({ name: "Gateway", description: "Takes every request from outside." });
    const id = await open(page, seed, [each]);
    await card(page, each).tap();
    await toggle(page).scrollIntoViewIfNeeded();
    await toggle(page).tap();

    await expect.poll(() => stored(seed, id, each)).toMatchObject({ width: 232, height: 82 });
    expect(await layout(shown(page, each))).toMatchObject({ height: 16, cut: false });
    await expectAccessible(page, ["region"]);
  });
});
