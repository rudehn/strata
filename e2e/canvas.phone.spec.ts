import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { expect, test } from "./fixtures.ts";

type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

type Path = [fromX: number, fromY: number, toX: number, toY: number];

/**
 * A finger, or two, put down on what is there and moved. Playwright has no gestures of its own beyond a tap.
 * @param hold How long to stay before lifting.
 */
async function touch(page: Page, paths: Path[], hold = 0): Promise<void> {
  await page.evaluate(
    async ({ paths, hold }) => {
      const STEPS = 4;
      const [first] = paths;
      const target = document.elementFromPoint(first![0], first![1])!;
      // WebKit on a desktop has the Touch interface but no constructor for it, so the events carry plain objects.
      const touches = (step: number) =>
        paths.map(([x1, y1, x2, y2], identifier) => {
          const x = x1 + ((x2 - x1) * step) / STEPS;
          const y = y1 + ((y2 - y1) * step) / STEPS;
          return { identifier, target, clientX: x, clientY: y, pageX: x, pageY: y };
        });
      const send = (type: string, all: object[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        const still = type === "touchend" ? [] : all;
        Object.defineProperties(event, {
          touches: { value: still },
          targetTouches: { value: still },
          changedTouches: { value: all },
          view: { value: window },
        });
        target.dispatchEvent(event);
      };
      send("touchstart", touches(0));
      const moves = paths.some(([x1, y1, x2, y2]) => x1 !== x2 || y1 !== y2);
      // Few enough that the first is well past what a finger held still may stray. A shorter one leaves the long press
      // waiting for the second, which a slow frame can put past its time.
      for (let step = 1; moves && step <= STEPS; step++) {
        send("touchmove", touches(step));
        await new Promise(requestAnimationFrame);
      }
      await new Promise((resolve) => setTimeout(resolve, hold));
      send("touchend", touches(STEPS));
    },
    { paths, hold },
  );
}

/** A finger drags what it is on 40px down, something cuts in, and then the finger goes on and lifts. */
async function interrupted(page: Page, from: { x: number; y: number }, cut: "touchstart" | "touchcancel") {
  await page.evaluate(
    async ({ from: { x, y }, cut }) => {
      const target = document.elementFromPoint(x, y)!;
      const finger = (identifier: number, dy: number) => ({
        identifier,
        target,
        clientX: x + identifier * 60,
        clientY: y + dy,
        pageX: x + identifier * 60,
        pageY: y + dy,
      });
      const send = async (type: string, changed: object[], down: object[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          touches: { value: down },
          targetTouches: { value: down },
          changedTouches: { value: changed },
          view: { value: window },
        });
        target.dispatchEvent(event);
        await new Promise(requestAnimationFrame);
      };
      await send("touchstart", [finger(0, 0)], [finger(0, 0)]);
      // Each well past what a finger held still may stray.
      for (let dy = 20; dy <= 40; dy += 20) await send("touchmove", [finger(0, dy)], [finger(0, dy)]);
      if (cut === "touchstart") {
        await send("touchstart", [finger(1, 40)], [finger(0, 40), finger(1, 40)]);
        await send("touchmove", [finger(0, 60)], [finger(0, 60), finger(1, 40)]);
        await send("touchend", [finger(1, 40)], [finger(0, 60)]);
        await send("touchend", [finger(0, 60)], []);
      } else await send("touchcancel", [finger(0, 40)], []);
    },
    { from, cut },
  );
}

/** Taps a node, and waits for the panel to open and to have moved the view out from under itself. */
async function select(page: Page, node: Locator): Promise<void> {
  await node.tap();
  await expect(node).toHaveClass(/selected/);
  await expect(page.getByRole("complementary")).toBeVisible();
  // The view is moved in the frame after the panel is first there.
  await page.evaluate(() => new Promise((shown) => requestAnimationFrame(() => requestAnimationFrame(shown))));
}

const still = (x: number, y: number): Path => [x, y, x, y];

const card = (name: string, x: number, y: number): Operation => ({
  op: "addNode",
  node: { id: randomUUID(), parentId: null, type: "service", name, description: "", properties: {}, x, y, width: 184, height: 64 },
});

async function open(page: Page, seed: Seeding, operations: Operation[] = [card("API", 0, 0)]): Promise<string> {
  const { id } = await seed.model("Shop");
  await seed.change(id, operations);
  await page.goto(`/models/${id}`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  return id;
}

async function middle(locator: Locator) {
  const { x, y, width, height } = (await locator.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

test("on a phone, a drag and a pinch move the view and a tap selects", async ({ page, seed }) => {
  const id = await open(page, seed);
  const node = page.getByRole("group", { name: "API, service" });
  const start = (await node.boundingBox())!;

  await touch(page, [[60, 600, 140, 660]]);
  await expect.poll(async () => (await node.boundingBox())!.x - start.x).toBeGreaterThan(60);

  const before = (await node.boundingBox())!;
  await touch(page, [
    [180, 500, 180, 560],
    [180, 440, 180, 380],
  ]);
  await expect.poll(async () => (await node.boundingBox())!.width).toBeGreaterThan(before.width * 1.3);

  await node.tap();
  await expect(node).toHaveClass(/selected/);
  expect((await seed.read(id)).revision).toBe(1);
});

test("a swipe that starts on a node pans, and only a selected node is dragged", async ({ page, seed }) => {
  const id = await open(page, seed);
  const node = page.getByRole("group", { name: "API, service" });
  const from = await middle(node);

  await touch(page, [[from.x, from.y, from.x + 40, from.y + 120]]);
  await expect.poll(async () => (await middle(node)).y - from.y).toBeGreaterThan(80);
  expect((await seed.read(id)).revision).toBe(1);

  await select(page, node);
  const now = await middle(node);
  await touch(page, [[now.x, now.y, now.x, now.y + 80]]);
  await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  expect((await seed.read(id)).nodes[0]!.y).toBeGreaterThan(40);
});

test("a long press opens the menu, from which a node can be deleted", async ({ page, seed }) => {
  const id = await open(page, seed);
  const on = await middle(page.getByRole("group", { name: "API, service" }));

  await touch(page, [still(on.x, on.y)], 700);
  await page.getByRole("menuitem", { name: "Delete" }).tap();

  await expect.poll(async () => (await seed.read(id)).nodes).toHaveLength(0);
});

test("a node is named from the menu of a long press", async ({ page, seed }) => {
  await open(page, seed);
  const on = await middle(page.getByRole("group", { name: "API, service" }));

  await touch(page, [still(on.x, on.y)], 700);
  await page.getByRole("menuitem", { name: "Rename" }).tap();

  await expect(page.locator(".react-flow").getByRole("textbox", { name: "Name" })).toBeFocused();
});

test("a model that can be read whole opens so, and the bar at the top is one", async ({ page, seed }) => {
  await open(page, seed, [card("Start", 0, 0), card("End", 320, 120)]);
  const width = page.viewportSize()!.width;

  for (const name of ["Start", "End"]) {
    const { x, width: wide } = (await page.getByRole("group", { name: `${name}, service` }).boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + wide).toBeLessThanOrEqual(width);
  }
  // One bar, with the name on one row and the buttons under it.
  expect((await page.locator(".react-flow").boundingBox())!.y).toBeLessThanOrEqual(80);
});

test("a model too wide to read whole opens on the card in its middle", async ({ page, seed }) => {
  await open(page, seed, [card("Start", 0, 0), card("Middle", 1600, 0), card("End", 3000, 0)]);

  const { x, width } = (await page.getByRole("group", { name: "Middle, service" }).boundingBox())!;
  expect(x + width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
  expect(width).toBeCloseTo(184 * 0.75, 0);
});

for (const [what, cut] of [
  ["a second finger", "touchstart"],
  ["the system taking the touch away", "touchcancel"],
] as const) {
  test(`a drag cut off by ${what} goes back, and the editor carries on`, async ({ page, seed }) => {
    const id = await open(page, seed);
    const node = page.getByRole("group", { name: "API, service" });
    await select(page, node);
    const resting = (await node.boundingBox())!;

    await interrupted(page, await middle(node), cut);

    await expect.poll(() => node.boundingBox()).toEqual(resting);
    await expect(page.getByRole("main").getByRole("status")).toHaveText("Saved");
    expect((await seed.read(id)).revision).toBe(1);
    const now = await middle(node);
    await touch(page, [[now.x, now.y, now.x, now.y + 80]]);
    await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
    await page.getByRole("button", { name: "Undo" }).tap();
    await expect.poll(async () => (await seed.read(id)).revision).toBe(3);
  });
}

test("offline, the bar at the top stays as tall as it was", async ({ page, seed, problems }) => {
  problems.allow(/Failed to load resource/);
  await open(page, seed);
  const canvas = page.locator(".react-flow");
  const before = (await canvas.boundingBox())!.y;
  await page.route("**/changes", (route) => route.abort());

  await page.getByRole("button", { name: "Add node" }).tap();

  const status = page.getByRole("main").getByRole("status");
  await expect(status).toHaveText("Offline - changes will be saved when you reconnect");
  expect((await canvas.boundingBox())!.y).toBe(before);
});

test("a double tap on a connection starts naming it", async ({ page, seed }) => {
  const [from, to] = [randomUUID(), randomUUID()];
  const node = (id: string, x: number): Operation => ({
    op: "addNode",
    node: { id, parentId: null, type: "service", name: "Node", description: "", properties: {}, x, y: 0, width: 184, height: 64 },
  });
  await open(page, seed, [
    node(from, 0),
    node(to, 400),
    { op: "addEdge", edge: { id: randomUUID(), sourceId: from, targetId: to, type: "", name: "", color: null, pattern: null, properties: {} } },
  ]);
  const line = page.locator(".react-flow__edge-path");
  const on = await line.evaluate((path: SVGPathElement) => {
    const { x, y } = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
    return { x, y };
  });

  await touch(page, [still(on.x, on.y)]);
  await touch(page, [still(on.x, on.y)]);

  await expect(page.getByRole("complementary").getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
});
