// A finger as the screen would give it to the browser, which makes of it what it would of a real one.
import type { Page } from "@playwright/test";

export interface Point {
  x: number;
  y: number;
}

/** One finger. */
export async function finger(page: Page) {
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
