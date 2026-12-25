// Lines and cards: a line bends round a card it does not join, or passes under it with a gap on both sides.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";

const WEB = randomUUID();
const LEDGER = randomUUID();
const IN_THE_WAY = randomUUID();

const node = (id: string, name: string, x: number, y: number): Operation => ({
  op: "addNode",
  node: { id, parentId: null, type: "", name, description: "", properties: {}, x, y, width: 184, height: 64 },
});
const edge = (sourceId: string, targetId: string, name: string): Operation => ({
  op: "addEdge",
  edge: { id: randomUUID(), sourceId, targetId, type: "", name, color: null, pattern: null, properties: {} },
});

/** Web writes to Ledger, and one card stands between them, a little low, which a gentle bend gets past. */
const PAST: Operation[] = [
  node(WEB, "Web", 0, 0),
  node(LEDGER, "Ledger", 640, 0),
  node(IN_THE_WAY, "Cache", 320, 16),
  edge(WEB, LEDGER, "writes"),
];

/** The same with a column of cards between them, taller than any bend. */
const UNDER: Operation[] = [
  node(WEB, "Web", 0, 0),
  node(LEDGER, "Ledger", 640, 0),
  ...[-216, -144, -72, 0, 72, 144, 216].map((y, i) => node(randomUUID(), `Wall ${i + 1}`, 320, y)),
  edge(WEB, LEDGER, "writes"),
];

type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

async function open(page: Page, seed: Seeding, operations: Operation[]): Promise<void> {
  const { id } = await seed.model("Shop");
  await seed.change(id, operations);
  await page.goto(`/models/${id}`);
  await zoomToFit(page);
  await expect(page.locator(".react-flow__node")).toHaveCount(operations.filter(({ op }) => op === "addNode").length);
  await page.evaluate(() => document.fonts.ready);
}

const connection = (page: Page) => page.getByRole("group", { name: "Connection from Web to Ledger: writes" });
const pieces = (page: Page) => connection(page).locator(".react-flow__edge-path");
/** How many parts the line is drawn in: one path, that starts anew after each gap. */
const parts = async (page: Page) => ((await pieces(page).getAttribute("d")) ?? "").split("M").length - 1;
const name = (page: Page) => page.locator(".strata-edge-name");
const over = (page: Page) => page.locator(".strata-edge-over");
const card = (page: Page, called: string) => page.getByRole("group", { name: called, exact: true });

/** Which of the drawn parts of all lines are within `near` px, at the zoom shown, of a card they do not join. */
const overCards = (page: Page, called: string, near = 8) =>
  page.locator(".react-flow").evaluate(
    (flow, { called, near }) => {
      const cards = [...flow.querySelectorAll<HTMLElement>(".react-flow__node")].filter((it) => it.ariaLabel === called);
      const zoom = new DOMMatrix(getComputedStyle(flow.querySelector(".react-flow__viewport")!).transform).a;
      return [...flow.querySelectorAll<SVGPathElement>(".react-flow__edge-path")].flatMap((path) =>
        cards.filter((element) => {
          const box = element.getBoundingClientRect();
          const by = near * zoom;
          return Array.from({ length: 401 }, (_, i) =>
            path.getPointAtLength((path.getTotalLength() * i) / 400).matrixTransform(path.getScreenCTM()!),
          ).some((p) => p.x > box.left - by && p.x < box.right + by && p.y > box.top - by && p.y < box.bottom + by);
        }),
      ).length;
    },
    { called, near },
  );

/** Every line as drawn and where every name is, in the model's coordinates. */
const picture = (page: Page) =>
  page.locator(".react-flow").evaluate((flow) => ({
    lines: [...flow.querySelectorAll(".react-flow__edge-path")].map((path) => path.getAttribute("d")).sort(),
    names: [...flow.querySelectorAll<HTMLElement>(".strata-edge-name")].map((it) => it.style.transform).sort(),
  }));

async function middle(locator: Locator) {
  const bounds = (await locator.boundingBox())!;
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

/** A point of the first drawn part of the line, clear of its name. */
const onLine = (page: Page) =>
  pieces(page)
    .first()
    .evaluate((path: SVGPathElement) => {
      const { x, y } = path.getPointAtLength(path.getTotalLength() * 0.3).matrixTransform(path.getScreenCTM()!);
      return { x, y };
    });

test("a line bends round a card in its way, with its name on it", async ({ page, seed }) => {
  await open(page, seed, PAST);

  await expect.poll(() => parts(page)).toBe(1);
  await expect(pieces(page)).toHaveAttribute("d", /Q/);
  expect(await overCards(page, "Cache")).toBe(0);
  const label = await middle(name(page));
  const off = await pieces(page).evaluate((path: SVGPathElement, at) => {
    const points = Array.from({ length: 401 }, (_, i) =>
      path.getPointAtLength((path.getTotalLength() * i) / 400).matrixTransform(path.getScreenCTM()!),
    );
    return Math.min(...points.map((p) => Math.hypot(p.x - at.x, p.y - at.y)));
  }, label);
  expect(off).toBeLessThan(20);
  await expectAccessible(page);
});

test("a line that cannot bend clear stops short of the cards, and is whole when pointed at or picked", async ({ page, seed }) => {
  await open(page, seed, UNDER);

  await expect.poll(() => parts(page)).toBe(2);
  for (let i = 1; i <= 7; i++) expect(await overCards(page, `Wall ${i}`)).toBe(0);
  await expect(over(page)).toHaveCount(0);
  const at = await middle(name(page));

  const point = await onLine(page);
  await page.mouse.move(point.x, point.y);
  await expect(over(page)).toHaveCount(1);
  // Whole, and in front of the cards: the same way as the part that takes the pointer.
  expect(await over(page).locator("path").getAttribute("d")).toBe(
    await connection(page).locator(".react-flow__edge-interaction").getAttribute("d"),
  );
  expect(Number(await over(page).evaluate((element) => getComputedStyle(element).zIndex))).toBeGreaterThan(1000);
  // Where it was, but for rounding: it is a box of another size now, about the same middle.
  const now = await middle(name(page));
  expect([now.x, now.y]).toEqual([expect.closeTo(at.x, 0), expect.closeTo(at.y, 0)]);
  await page.mouse.move(0, 0);
  await expect(over(page)).toHaveCount(0);

  await connection(page).focus();
  await expect(over(page)).toHaveCount(1);
  await expect(over(page).locator("path")).toHaveAttribute("marker-end", "url(#strata-arrow-selected)");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(over(page)).toHaveCount(1);
  await expectAccessible(page);

  // A card under the line is clicked as if the line were not there.
  await card(page, "Wall 4").click();
  await expect(card(page, "Wall 4")).toHaveClass(/selected/);
});

test("a line settles when the card that was dragged is let go", async ({ page, seed }) => {
  await open(page, seed, PAST);
  const bent = await pieces(page).getAttribute("d");
  const from = await middle(card(page, "Cache"));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 200, { steps: 10 });
  // Not this line's card: it stays as it was until the drag is over.
  await expect(pieces(page)).toHaveAttribute("d", bent!);
  await page.mouse.up();
  await expect(pieces(page)).toHaveAttribute("d", /L/);

  // Put back, it is in the way again.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pieces(page)).toHaveAttribute("d", bent!);
});

test("while a card is dragged its own lines are straight and whole", async ({ page, seed }) => {
  await open(page, seed, UNDER);
  await expect.poll(() => parts(page)).toBe(2);
  const from = await middle(card(page, "Ledger"));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 8, { steps: 5 });
  await expect.poll(() => parts(page)).toBe(1);
  await expect(pieces(page)).toHaveAttribute("d", /L/);
  await page.mouse.up();
  await expect.poll(() => parts(page)).toBe(2);
});

test("a layer is drawn the same after a reload", async ({ page, seed }) => {
  await open(page, seed, [...PAST, node(randomUUID(), "Audit", 320, 240), edge(LEDGER, WEB, "answers")]);
  await expect(name(page)).toHaveCount(2);
  const before = await picture(page);

  await page.reload();

  await expect(name(page)).toHaveCount(2);
  await expect.poll(() => picture(page)).toEqual(before);
});

/** 700 cards in rows of 28, and in the first row a line bent past the card in its middle. */
function many(): { operations: Operation[]; from: string; to: string } {
  const ids = Array.from({ length: 700 }, () => randomUUID());
  const operations = ids.map((id, i) => {
    const [column, row] = [i % 28, Math.floor(i / 28)];
    // The middle one of the first three stands a little low, so the line past it bends up.
    return node(id, `Card ${i + 1}`, column * 320, row * 256 + (i === 1 ? 16 : 0));
  });
  return { operations: [...operations, edge(ids[0]!, ids[2]!, "")], from: ids[0]!, to: ids[2]! };
}

test("in a large layer, a bent line is drawn while only its bend is in view", async ({ page, seed }) => {
  const { operations } = many();
  await open(page, seed, operations);
  const line = page.getByRole("group", { name: "Connection from Card 1 to Card 3" });
  // All is in view as it opens, and the line passes above the cards of its row.
  await expect(line).toHaveCount(1);
  const bend = await line.locator(".react-flow__edge-path").evaluate((path: SVGPathElement) => {
    const box = path.getBBox();
    return box.y;
  });
  expect(bend).toBeLessThan(0);

  // In close, and then along until the bottom of the view is just above the cards of the first row.
  const canvas = (await page.locator(".react-flow").boundingBox())!;
  const view = () =>
    page.locator(".react-flow__viewport").evaluate((element) => {
      const { a, e, f } = new DOMMatrix(getComputedStyle(element).transform);
      return { zoom: a, x: e, y: f };
    });
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  while ((await view()).zoom < 1) await page.mouse.wheel(0, -100);
  const panTo = async (x: number, y: number) => {
    // A drag by little enough to stay on screen, over and over.
    for (let i = 0; i < 40; i++) {
      const now = await view();
      const [dx, dy] = [x - now.x, y - now.y];
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const from = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + Math.max(-300, Math.min(300, dx)), from.y + Math.max(-200, Math.min(200, dy)), { steps: 4 });
      await page.mouse.up();
    }
  };
  const { zoom } = await view();
  // The middle of the line across the canvas, and its bottom edge between the top of the bend and the cards' tops.
  await panTo(canvas.width / 2 - 412 * zoom, canvas.height - (bend / 2) * zoom);

  await expect(line).toHaveCount(1);
  expect((await line.locator(".react-flow__edge-path").boundingBox())!.y).toBeLessThan(canvas.y + canvas.height);
  // Cards out of view are left out.
  await expect(card(page, "Card 700")).toHaveCount(0);

  // Further, so that the bend is out of view too.
  await panTo(canvas.width / 2 - 412 * zoom, canvas.height + 4000);
  await expect(line).toHaveCount(0);
});

test("a selected line stays in front while its card is dragged", async ({ page, seed }) => {
  await open(page, seed, UNDER);
  // All, so that the line stays selected as a card of its own is dragged.
  await page.keyboard.press("ControlOrMeta+a");
  await expect(over(page)).toHaveCount(1);
  const from = await middle(card(page, "Ledger"));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 40, { steps: 5 });
  await expect.poll(() => parts(page)).toBe(1);
  await expect(over(page)).toHaveCount(1);
  await page.mouse.up();
});

test("far out, where no name can be read, pointing at a line says it", async ({ page, seed }) => {
  // Far apart, so that the layer opens too far out for names.
  await open(page, seed, [node(WEB, "Web", 0, 0), node(LEDGER, "Ledger", 6000, 0), edge(WEB, LEDGER, "writes")]);
  await expect(name(page)).toHaveCount(0);
  await expect(connection(page).locator("title")).toHaveCount(0);

  const at = await onLine(page);
  await page.mouse.move(at.x, at.y);

  await expect(connection(page).locator("title")).toHaveText("writes");
});
