// A layer of over 600 cards, of which only what is in view is drawn: what is done to many cards, or to one that is out
// of view, has to work all the same.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const ACROSS = 28;
const [COLUMN, ROW] = [320, 256];
const CARDS = 700;
// What the last card of the first row is called, which search finds by itself.
const GATE = "Gatehouse";

const ids = Array.from({ length: CARDS }, () => randomUUID());
const at = (i: number) => ({ x: (i % ACROSS) * COLUMN, y: Math.floor(i / ACROSS) * ROW });
const OPERATIONS: Operation[] = [
  ...ids.map((id, i): Operation => ({
    op: "addNode",
    node: { id, parentId: null, type: "", name: i === ACROSS - 1 ? GATE : `Card ${i + 1}`, description: "", properties: {}, ...at(i), width: 184, height: 64 },
  })),
  // From the first card to the last of its row, far out of view when the first is looked at closely.
  {
    op: "addEdge",
    edge: { id: randomUUID(), sourceId: ids[0]!, targetId: ids[ACROSS - 1]!, type: "", name: "", color: null, pattern: null, properties: {} },
  },
];

type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

const view = (page: Page) =>
  page.locator(".react-flow__viewport").evaluate((element) => {
    const { a, e, f } = new DOMMatrix(getComputedStyle(element).transform);
    return { zoom: a, x: e, y: f };
  });

/** Opens the layer and comes in close on its first card. */
async function open(page: Page, seed: Seeding): Promise<string> {
  const { id } = await seed.model("Depot");
  await seed.change(id, OPERATIONS);
  await page.goto(`/models/${id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(CARDS);
  const corner = (await page.locator(`.react-flow__node[data-id="${ids[0]!}"]`).boundingBox())!;
  await page.mouse.move(corner.x, corner.y);
  while ((await view(page)).zoom < 1) await page.mouse.wheel(0, -100);
  await expect(card(page, "Card 700")).toHaveCount(0);
  return id;
}

const card = (page: Page, called: string) => page.getByRole("group", { name: called, exact: true });
/** The cards in the page, but for the bare ends of lines. */
const drawn = (page: Page) => page.locator(".react-flow__node:not(.react-flow__node-away)");
const placed = async (seed: Seeding, id: string) =>
  new Map((await seed.read(id)).nodes.map((node) => [node.id, { x: node.x, y: node.y }]));

/** A point of the canvas with nothing on it. */
const empty = (page: Page, from: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    for (let dy = 0; dy < 200; dy += 4) {
      for (let dx = 0; dx < 200; dx += 4) {
        if (document.elementFromPoint(x + dx, y + dy)?.classList.contains("react-flow__pane")) return { x: x + dx, y: y + dy };
      }
    }
    throw new Error("Nothing is empty there.");
  }, from);

test("selecting all draws no more than is in view", async ({ page, seed }) => {
  await open(page, seed);
  const before = await drawn(page).count();

  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".react-flow__node.selected").first()).toBeVisible();

  expect(await drawn(page).count()).toBeLessThanOrEqual(before + 1);
});

test("dragging all that is selected moves every card, out of view too, as one change", async ({ page, seed }) => {
  const id = await open(page, seed);
  const before = await placed(seed, id);
  await page.keyboard.press("ControlOrMeta+a");
  const box = (await drawn(page).first().boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 40, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await placed(seed, id)).get(ids[CARDS - 1]!)).not.toEqual(before.get(ids[CARDS - 1]!));
  const after = await placed(seed, id);
  const shifts = new Set(
    ids.map((each) => {
      const [was, now] = [before.get(each)!, after.get(each)!];
      return `${Number(now.x) - Number(was.x)},${Number(now.y) - Number(was.y)}`;
    }),
  );
  expect([...shifts]).toHaveLength(1);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => [...(await placed(seed, id))].sort()).toEqual([...before].sort());
});

test("the keyboard goes to a card found by search that a drawn line ends at", async ({ page, seed }) => {
  await open(page, seed);
  // Its line is drawn, so it is there as an end, with nothing to see.
  await expect(page.locator(`.react-flow__node-away[data-id="${ids[ACROSS - 1]!}"]`)).toHaveCount(1);

  await page.keyboard.press("/");
  await page.getByRole("combobox", { name: "Search the model" }).fill(GATE);
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");

  await expect(card(page, GATE)).toBeFocused();
});

// The box is drawn on the screen and the view moves under it as the pointer nears the edge.
for (const [what, back] of [["grows", false], ["is taken back again", true]] as const) {
  test(`a box selection takes what is in it, while the view moves and it ${what}`, async ({ page, seed }) => {
    const id = await open(page, seed);
    const before = await placed(seed, id);
    const canvas = (await page.locator(".react-flow").boundingBox())!;
    const flowAt = async ({ x, y }: { x: number; y: number }) => {
      const now = await view(page);
      return { x: (x - canvas.x - now.x) / now.zoom, y: (y - canvas.y - now.y) / now.zoom };
    };
    // Above and left of the first card.
    const start = await empty(page, { x: canvas.x + 4, y: canvas.y + 4 });
    const started = await flowAt(start);
    const first = await view(page);

    await page.keyboard.down("Shift");
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    const edgeOf = { x: canvas.x + canvas.width - 4, y: canvas.y + canvas.height / 2 };
    await page.mouse.move(edgeOf.x, edgeOf.y, { steps: 8 });
    // Held at the edge, a nudge at a time, until the view has gone well past what was drawn at first.
    for (let i = 0; i < 400 && (await view(page)).x > first.x - 2500; i++) {
      await page.mouse.move(edgeOf.x, edgeOf.y + (i % 2));
    }
    expect((await view(page)).x).toBeLessThan(first.x - 2500);
    const end = back ? { x: canvas.x + canvas.width / 2, y: edgeOf.y } : { x: edgeOf.x - 200, y: edgeOf.y };
    await page.mouse.move(end.x, end.y, { steps: 8 });
    const ended = await flowAt(end);
    await page.mouse.up();
    await page.keyboard.up("Shift");

    // Which were taken shows in which of them an arrow key moves.
    await page.keyboard.press("ArrowDown");
    const inBox = ids.filter((_, i) => {
      const { x, y } = at(i);
      return x >= started.x && y >= started.y && x + 184 <= ended.x && y + 64 <= ended.y;
    });
    expect(inBox.length).toBeGreaterThan(3);
    await expect
      .poll(async () => {
        const after = await placed(seed, id);
        return ids.filter((each) => after.get(each)!.y !== before.get(each)!.y);
      })
      .toEqual(inBox);
  });
}

/** Which cards are selected shows in which of them an arrow key moves. */
async function movedByArrow(page: Page, seed: Seeding, id: string): Promise<string[]> {
  const before = await placed(seed, id);
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => [...(await placed(seed, id))].some(([each, at]) => at.y !== before.get(each)!.y)).toBe(true);
  const after = await placed(seed, id);
  return ids.filter((each) => after.get(each)!.y !== before.get(each)!.y);
}

/** Pans until what was on screen is well out of it. */
async function panAway(page: Page): Promise<void> {
  const canvas = (await page.locator(".react-flow").boundingBox())!;
  for (let i = 0; i < 3; i++) {
    const from = await empty(page, { x: canvas.x + canvas.width - 260, y: canvas.y + canvas.height / 2 });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 900, from.y, { steps: 6 });
    await page.mouse.up();
    // The click a drag ends in is swallowed until the page has had a turn: what is clicked next is not to be it.
    await page.evaluate(() => new Promise((done) => setTimeout(done)));
  }
}

/** The card nearest the middle of the screen, and which it is. */
async function inMiddle(page: Page): Promise<{ id: string; x: number; y: number }> {
  return page.evaluate(() => {
    const canvas = document.querySelector(".react-flow")!.getBoundingClientRect();
    const [x, y] = [canvas.x + canvas.width / 2, canvas.y + canvas.height / 2];
    const found = [...document.querySelectorAll<HTMLElement>(".react-flow__node:not(.react-flow__node-away)")]
      .map((element) => {
        const box = element.getBoundingClientRect();
        return { id: element.dataset.id!, x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    return found[0]!;
  });
}

test("a click on a card lets go of what was selected out of view", async ({ page, seed }) => {
  const id = await open(page, seed);
  await card(page, "Card 1").click();
  await card(page, "Card 2").click({ modifiers: ["Shift"] });
  await panAway(page);
  await expect(card(page, "Card 1")).toHaveCount(0);

  const other = await inMiddle(page);
  await page.mouse.click(other.x, other.y);
  expect(await movedByArrow(page, seed, id)).toEqual([other.id]);
});

test("a click on a card while all are selected, then on another, leaves only that one", async ({ page, seed }) => {
  const id = await open(page, seed);
  await page.keyboard.press("ControlOrMeta+a");
  // A click on nothing lets all go; then one card.
  const nothing = await empty(page, { x: 600, y: 400 });
  await page.mouse.click(nothing.x, nothing.y);
  const other = await inMiddle(page);
  await page.mouse.click(other.x, other.y);

  expect(await movedByArrow(page, seed, id)).toEqual([other.id]);
});

test("a new box lets go of what was selected out of view", async ({ page, seed }) => {
  const id = await open(page, seed);
  await card(page, "Card 1").click();
  await card(page, "Card 2").click({ modifiers: ["Shift"] });
  await panAway(page);
  const other = await inMiddle(page);
  const zoom = (await view(page)).zoom;

  await page.keyboard.down("Shift");
  await page.mouse.move(other.x - 100 * zoom, other.y - 40 * zoom);
  await page.mouse.down();
  await page.mouse.move(other.x + 100 * zoom, other.y + 40 * zoom, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Shift");

  expect(await movedByArrow(page, seed, id)).toEqual([other.id]);
});

test("a click on a connection lets go of the cards selected out of view", async ({ page, seed }) => {
  await open(page, seed);
  await card(page, "Card 1").click();
  await card(page, "Card 2").click({ modifiers: ["Shift"] });
  await panAway(page);
  // Card 1 is still there as the end of the line, and says it is selected.
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);

  const at = await page
    .locator(".react-flow__edge-path")
    .first()
    .evaluate((path: SVGPathElement) => {
      // Somewhere along it that is on screen and uncovered.
      for (let i = 1; i < 200; i++) {
        const { x, y } = path.getPointAtLength((path.getTotalLength() * i) / 200).matrixTransform(path.getScreenCTM()!);
        if (document.elementFromPoint(x, y)?.classList.contains("react-flow__edge-interaction")) return { x, y };
      }
      throw new Error("None of the line is in the open.");
    });
  await page.mouse.click(at.x, at.y);

  await expect(page.locator(".react-flow__edge.selected")).toHaveCount(1);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
});
