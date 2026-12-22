import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

/** A finger, or two, moving across the canvas. Playwright has no gestures of its own beyond a tap. */
async function touch(page: Page, paths: [number, number, number, number][]): Promise<void> {
  await page.evaluate(async (paths) => {
    const pane = document.querySelector(".react-flow__pane")!;
    // WebKit on a desktop has the Touch interface but no constructor for it, so the events carry plain objects.
    const touches = (step: number) =>
      paths.map(([x1, y1, x2, y2], identifier) => {
        const x = x1 + ((x2 - x1) * step) / 10;
        const y = y1 + ((y2 - y1) * step) / 10;
        return { identifier, target: pane, clientX: x, clientY: y, pageX: x, pageY: y };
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
      pane.dispatchEvent(event);
    };
    send("touchstart", touches(0));
    for (let step = 1; step <= 10; step++) {
      send("touchmove", touches(step));
      await new Promise(requestAnimationFrame);
    }
    send("touchend", touches(10));
  }, paths);
}

test("on a phone, a drag and a pinch move the view and a tap selects", async ({ page, seed }) => {
  const { id } = await seed.model("Shop");
  await seed.change(id, [
    {
      op: "addNode",
      node: { id: randomUUID(), parentId: null, type: "service", name: "API", description: "", properties: {}, x: 0, y: 0, width: 184, height: 64 },
    },
  ]);
  await page.goto(`/models/${id}`);
  const node = page.getByRole("group", { name: "API, service" });
  await expect(node).toBeVisible();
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
