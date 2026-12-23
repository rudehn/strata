// Gestures whose timing matters, from real touch input: the browser makes of it what it would of a finger, which the
// events canvas.phone.spec.ts makes by hand do not.
import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { expect, test } from "./fixtures.ts";

test.use(devices["Pixel 7"]);

interface Point {
  x: number;
  y: number;
}

const nodeAt = (name: string, y: number): Operation => ({
  op: "addNode",
  node: { id: randomUUID(), parentId: null, type: "service", name, description: "", properties: {}, x: 0, y, width: 184, height: 64 },
});

/** One finger, given to the browser as the screen would give it. */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: Point[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  return {
    down: (at: Point) => send("touchStart", at),
    async move(from: Point, to: Point) {
      for (let step = 1; step <= 6; step++) {
        await send("touchMove", { x: from.x + ((to.x - from.x) * step) / 6, y: from.y + ((to.y - from.y) * step) / 6 });
      }
    },
    up: () => send("touchEnd"),
    async tap(at: Point) {
      await send("touchStart", at);
      await send("touchEnd");
    },
  };
}

// Sooner than the panel opens after a tap it would cover.
for (const after of [150, 250]) {
  test(`a card dragged ${after} ms after it was tapped stays under the finger`, async ({ page, seed }) => {
    const { id } = await seed.model("Shop");
    await seed.change(id, [nodeAt("Web", 0), nodeAt("API", 900)]);
    await page.goto(`/models/${id}`);
    const api = page.getByRole("group", { name: "API, service" });
    const sheet = page.getByRole("complementary", { name: "Node" });
    await expect(api).toBeVisible();
    const start = (await api.boundingBox())!;
    const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
    // Where the panel will be.
    expect(from.y).toBeGreaterThan(page.viewportSize()!.height / 2);
    const to = { x: from.x + 60, y: from.y - 90 };
    const touch = await finger(page);
    const offFinger = async () => {
      const { x, y, width, height } = (await api.boundingBox())!;
      return Math.hypot(x + width / 2 - to.x, y + height / 2 - to.y);
    };

    await touch.tap(from);
    await page.waitForTimeout(after);
    await touch.down(from);
    await touch.move(from, to);
    // Held for well past the time the panel would have opened.
    await page.waitForTimeout(800);

    // A drag starts only once the finger has gone a little way, so the card trails it by that much.
    expect(await offFinger()).toBeLessThan(32);
    await expect(sheet).toHaveCount(0);

    await touch.up();

    await expect(sheet).toBeVisible();
    await expect.poll(async () => (await seed.read(id)).revision).toBe(2);
  });
}

test("a tap with no drag after it opens the panel", async ({ page, seed }) => {
  const { id } = await seed.model("Shop");
  await seed.change(id, [nodeAt("Web", 0), nodeAt("API", 900)]);
  await page.goto(`/models/${id}`);
  const api = page.getByRole("group", { name: "API, service" });
  await expect(api).toBeVisible();
  const { x, y, width, height } = (await api.boundingBox())!;

  await (await finger(page)).tap({ x: x + width / 2, y: y + height / 2 });

  await expect(page.getByRole("complementary", { name: "Node" })).toBeVisible();
});

/** Two fingers, each of which can be lifted on its own, by naming it in a touchEnd. */
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: (Point & { id: number })[]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  return { send };
}

test("the view stays while one finger of a pinch is still down, though a tap came just before", async ({ page, seed }) => {
  const { id } = await seed.model("Shop");
  await seed.change(id, [nodeAt("Web", 0), nodeAt("API", 900)]);
  await page.goto(`/models/${id}`);
  const api = page.getByRole("group", { name: "API, service" });
  const sheet = page.getByRole("complementary", { name: "Node" });
  await expect(api).toBeVisible();
  const { x, y, width, height } = (await api.boundingBox())!;
  const node = { x: x + width / 2, y: y + height / 2 };
  const left = { id: 1, x: 100, y: 300 };
  const right = { id: 2, x: 300, y: 300 };
  const touch = await fingers(page);

  await (await finger(page)).tap(node);
  await touch.send("touchStart", [left]);
  await touch.send("touchStart", [left, right]);
  await touch.send("touchMove", [left, right]);
  await touch.send("touchEnd", [right]);
  const view = page.locator(".react-flow__viewport");
  const before = await view.getAttribute("style");
  // Held for well past the time the panel would have opened.
  await page.waitForTimeout(800);

  await expect(sheet).toHaveCount(0);
  expect(await view.getAttribute("style")).toBe(before);

  await touch.send("touchEnd", []);

  await expect(sheet).toBeVisible();
});

test("a tap on a card partly off the screen moves nothing", async ({ page, seed }) => {
  const { id } = await seed.model("Shop");
  await seed.change(id, [nodeAt("Web", 0), nodeAt("API", 900)]);
  await page.goto(`/models/${id}`);
  const web = page.getByRole("group", { name: "Web, service" });
  await expect(web).toBeVisible();
  const start = (await web.boundingBox())!;
  const touch = await finger(page);
  // The empty canvas, dragged until half of the card is off the left.
  const from = { x: page.viewportSize()!.width - 30, y: start.y + start.height + 60 };
  const to = { x: from.x - start.x - start.width / 2, y: from.y };
  await touch.down(from);
  await touch.move(from, to);
  await touch.up();
  await expect.poll(async () => (await web.boundingBox())!.x).toBeLessThan(-start.width / 3);
  const view = () => page.locator(".react-flow__viewport").getAttribute("style");
  const before = await view();

  const at = (await web.boundingBox())!;
  await touch.tap({ x: at.x + at.width - 10, y: at.y + 10 });

  await expect(page.getByRole("complementary", { name: "Node" })).toBeVisible();
  expect(await view()).toBe(before);
});
