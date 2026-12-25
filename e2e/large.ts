// A layer of over 600 cards in rows, and what the tests of one do with it.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect, zoomToFit } from "./fixtures.ts";
import type { test } from "./fixtures.ts";

export const ACROSS = 28;
export const [COLUMN, ROW] = [320, 256];
export const CARDS = 700;
// Few enough that all of them are drawn.
export const SMALL = 112;
// What the last card of the first row is called, which search finds by itself.
export const GATE = "Gatehouse";

export const ids = Array.from({ length: CARDS }, () => randomUUID());
export const at = (i: number) => ({ x: (i % ACROSS) * COLUMN, y: Math.floor(i / ACROSS) * ROW });

/** The first `count` of the cards. */
function operations(count: number): Operation[] {
  return [
    ...ids.slice(0, count).map((id, i): Operation => ({
      op: "addNode",
      node: { id, parentId: null, type: "", name: i === ACROSS - 1 ? GATE : `Card ${i + 1}`, description: "", properties: {}, ...at(i), width: 184, height: 64 },
    })),
    // From the first card to the last of its row, far out of view when the first is looked at closely.
    {
      op: "addEdge",
      edge: { id: randomUUID(), sourceId: ids[0]!, targetId: ids[ACROSS - 1]!, type: "", name: "", color: null, pattern: null, properties: {} },
    },
  ];
}

export type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

export const view = (page: Page) =>
  page.locator(".react-flow__viewport").evaluate((element) => {
    const { a, e, f } = new DOMMatrix(getComputedStyle(element).transform);
    return { zoom: a, x: e, y: f };
  });

/** Opens the layer and comes in close on its first card. */
export async function open(page: Page, seed: Seeding, count = CARDS): Promise<string> {
  const { id } = await seed.model("Depot");
  await seed.change(id, operations(count));
  await page.goto(`/models/${id}`);
  // A layer this large opens close on its middle, so all of it is asked for, to start from the first card.
  await zoomToFit(page);
  const first = page.locator(`.react-flow__node[data-id="${ids[0]!}"]`);
  await expect(first).toBeVisible();
  const corner = (await first.boundingBox())!;
  await page.mouse.move(corner.x, corner.y);
  while ((await view(page)).zoom < 1) await page.mouse.wheel(0, -100);
  if (count > SMALL) await expect(card(page, `Card ${count}`)).toHaveCount(0);
  return id;
}

export const card = (page: Page, called: string) => page.getByRole("group", { name: called, exact: true });
/** The cards in the page, but for the bare ends of lines. */
export const drawn = (page: Page) => page.locator(".react-flow__node:not(.react-flow__node-away)");
export const placed = async (seed: Seeding, id: string) =>
  new Map((await seed.read(id)).nodes.map((node) => [node.id, { x: Number(node.x), y: Number(node.y) }]));

/** A point of the canvas with nothing on it. */
export const empty = (page: Page, from: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    for (let dy = 0; dy < 200; dy += 4) {
      for (let dx = 0; dx < 200; dx += 4) {
        if (document.elementFromPoint(x + dx, y + dy)?.classList.contains("react-flow__pane")) return { x: x + dx, y: y + dy };
      }
    }
    throw new Error("Nothing is empty there.");
  }, from);

/** Which cards are selected shows in which of them an arrow key moves. */
export async function movedByArrow(page: Page, seed: Seeding, id: string): Promise<string[]> {
  const before = await placed(seed, id);
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => [...(await placed(seed, id))].some(([each, now]) => now.y !== before.get(each)!.y)).toBe(true);
  const after = await placed(seed, id);
  return ids.filter((each) => after.has(each) && after.get(each)!.y !== before.get(each)!.y);
}
