// Models of very different shapes, all held to one thing: no text lies on a card or on other text.
import type { Page } from "@playwright/test";
import { expect, test, zoomToFit } from "./fixtures.ts";
import { SHAPES } from "./shapes.ts";

/** What lies on what, of the names on lines, the notes over the canvas and the cards. */
const overlaps = (page: Page, notes: boolean) =>
  page.evaluate((notes) => {
    const canvas = document.querySelector(".react-flow")!.getBoundingClientRect();
    const all = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .map((element) => ({ text: element.textContent.trim(), box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && box.right > canvas.left && box.left < canvas.right && box.bottom > canvas.top && box.top < canvas.bottom);
    const names = all(".strata-edge-name");
    const cards = all(".react-flow__node .strata-card");
    const over = notes ? all("[data-over-canvas] > *") : [];
    const found: string[] = [];
    // Half a pixel either way is how boxes are rounded, not text on text.
    const meet = (a: DOMRect, b: DOMRect) =>
      a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const against = (of: typeof names, others: typeof names, what: string) => {
      for (const [n, a] of of.entries()) {
        for (const [m, b] of others.entries()) if ((of !== others || m > n) && meet(a.box, b.box)) found.push(`${a.text} on ${what} ${b.text}`);
      }
    };
    against(names, cards, "card");
    against(names, names, "name");
    against(over, cards, "card");
    against(over, names, "name");
    return found;
  }, notes);

/** Waits for what is worked out a frame or two after the view comes to rest. */
const settled = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 300)));

for (const make of SHAPES) {
  const shape = make();
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    test(`${shape.name} at ${width} px has no text on a card or on other text`, async ({ page, seed }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      const { id } = await seed.model(shape.name);
      await seed.change(id, shape.operations);
      for (const layer of shape.layers) {
        const where = layer ?? "the top";
        await page.goto(layer === null ? `/models/${id}` : `/models/${id}/${shape.idOf(layer)}`);
        await expect(page.locator(".react-flow__node").first()).toBeVisible();
        await settled(page);
        expect(await overlaps(page, false), `${where}, as it opens`).toEqual([]);

        await zoomToFit(page);
        await settled(page);
        expect(await overlaps(page, true), `${where}, all of it`).toEqual([]);
      }
    });
  }
}

test("draws a dotted line unbroken far out, where its dots would all but vanish", async ({ page, seed }) => {
  const shape = SHAPES[0]!();
  const { id } = await seed.model(shape.name);
  await seed.change(id, shape.operations);
  await page.goto(`/models/${id}`);
  const dotted = page.locator('.react-flow__edge .strata-line[data-pattern="dotted"]').first();
  await expect(dotted).toBeAttached();
  await expect(dotted).not.toHaveCSS("stroke-dasharray", "none");

  const out = page.getByRole("application", { name: "Canvas" });
  await out.hover({ position: { x: 20, y: 300 } });
  await page.mouse.wheel(0, 2000);
  await expect(dotted).toHaveCSS("stroke-dasharray", "none");
});
