import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, edge, node, openRack } from "./rack.ts";

const view = (page: Page) =>
  page.locator(".react-flow__viewport").evaluate((viewport: HTMLElement) => {
    const { a: zoom, e: x, f: y } = new DOMMatrix(viewport.style.transform);
    return { zoom, x, y };
  });

/** A node with three cards inside, further apart than the canvas is wide. */
function wide() {
  const room = randomUUID();
  const inside = [0, 600, 1200].map((x, n) => node(randomUUID(), `Shelf ${n + 1}`, x, 0, room));
  return { room, operations: [node(room, "Room", 0, 0), ...inside] };
}

test("a layer opened from a selected node has the room of the panel that has closed", async ({ page, seed }) => {
  await openRack(page, seed, undefined, wide().operations);
  await card(page, "Room, 3 inside").click();
  await expect(page.getByRole("complementary")).toBeVisible();

  await page.keyboard.press("o");
  await expect(card(page, "Shelf 1")).toBeVisible();
  await expect(page.getByRole("complementary")).toHaveCount(0);
  const opened = await view(page);
  await page.getByRole("button", { name: "Zoom to fit" }).click();
  // The fit is animated.
  await page.waitForTimeout(400);
  const fitted = await view(page);

  expect(opened.zoom).toBeCloseTo(fitted.zoom, 3);
  expect(opened.x).toBeCloseTo(fitted.x, 0);
});

/** A layer with cards at these places, inside a node that nothing else is in. */
function room(places: [number, number][]) {
  const id = randomUUID();
  const inside = places.map(([x, y], n) => node(randomUUID(), `Shelf ${n + 1}`, x, y, id));
  return { id, operations: [node(id, "Room", 0, 0), ...inside] };
}

/** Where the middle of a card is, from the middle of the canvas. */
async function off(page: Page, name: string) {
  const [shown, canvas] = await Promise.all([card(page, name).boundingBox(), page.locator(".react-flow").boundingBox()]);
  return Math.hypot(
    shown!.x + shown!.width / 2 - canvas!.x - canvas!.width / 2,
    shown!.y + shown!.height / 2 - canvas!.y - canvas!.height / 2,
  );
}

test("a layer that fits at half size or more opens with all of it shown", async ({ page, seed }) => {
  const { id, operations } = room([[0, 0], [1600, 0]]);
  await openRack(page, seed, id, operations);

  await expect(card(page, "Shelf 1")).toBeInViewport({ ratio: 1 });
  await expect(card(page, "Shelf 2")).toBeInViewport({ ratio: 1 });
  expect((await view(page)).zoom).toBeGreaterThanOrEqual(0.5);
});

test("one too wide for that, stand-ins and all, opens with all that is inside", async ({ page, seed }) => {
  const { id, operations } = room([[0, 0], [1600, 0]]);
  const inside = operations.flatMap((operation) => (operation.op === "addNode" && operation.node.parentId ? [operation.node.id] : []));
  const far = randomUUID();
  await openRack(page, seed, id, [...operations, node(far, "Depot", 4000, 0), edge(far, inside[0]!)]);

  await expect(card(page, "Shelf 1")).toBeInViewport({ ratio: 1 });
  await expect(card(page, "Shelf 2")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".react-flow__node-standIn")).not.toBeInViewport({ ratio: 1 });
  expect((await view(page)).zoom).toBeGreaterThanOrEqual(0.5);

  await page.getByRole("button", { name: "Zoom to fit" }).click();
  await expect(page.locator(".react-flow__node-standIn")).toBeInViewport({ ratio: 1 });
});

test("one too large even for that opens at a readable size on the card nearest the middle", async ({ page, seed }) => {
  const { id, operations } = room([[0, 0], [6000, 0], [3100, 80], [0, 4000], [6000, 4000]]);
  await openRack(page, seed, id, operations);

  await expect(card(page, "Shelf 3")).toBeInViewport({ ratio: 1 });
  expect((await view(page)).zoom).toBeCloseTo(0.75, 3);
  expect(await off(page, "Shelf 3")).toBeLessThan(2);
});

const empty = () => {
  const [bin, lid] = [randomUUID(), randomUUID()];
  return { bin, operations: [node(bin, "Bin", 0, 0), node(lid, "Lid", 400, 0), edge(lid, bin, "covers")] };
};
const details = (page: Page) => page.getByRole("complementary", { name: "Node" });

for (const how of ["O", "its address"]) {
  test(`a node with nothing inside, opened by ${how}, shows its details and connections`, async ({ page, seed }) => {
    const { bin, operations } = empty();
    if (how === "O") {
      await openRack(page, seed, undefined, operations);
      await card(page, "Bin").click();
      await page.keyboard.press("o");
    } else await openRack(page, seed, bin, operations);

    await expect(details(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Bin");
    await expect(details(page).getByRole("button", { name: "From Lid, at the top: covers" })).toBeVisible();
    await expect(page.getByText("Nothing is inside Bin yet.")).toContainText("press N, to add a node");
    // The keyboard is the canvas's, and on a page just loaded it is nowhere, which the canvas takes for its own.
    await expect(page.locator(how === "O" ? "[data-canvas]" : "body")).toBeFocused();

    await details(page).getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("complementary")).toHaveCount(0);
    await page.keyboard.press("n");
    await expect(card(page, "New node")).toBeVisible();
  });
}

test("a node with something inside opens with no panel", async ({ page, seed }) => {
  const { id, operations } = room([[0, 0]]);
  await openRack(page, seed, id, operations);

  await expect(card(page, "Shelf 1")).toBeVisible();
  await expect(page.getByRole("complementary")).toHaveCount(0);
});
