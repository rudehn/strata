import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import type { Operation } from "@strata/core";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { card, edge, node, openRack } from "./rack.ts";

// The host rules in the config are Chromium's.
test.use({ ...devices["iPhone 15"], launchOptions: {} });

const [TRAY, SINK, SHED] = [randomUUID(), randomUUID(), randomUUID()];
const OUTSIDE: Operation[] = [
  node(TRAY, "Tray", 0, 0),
  node(SHED, "Shed", 400, 0),
  node(SINK, "Sink", 0, 0, TRAY),
  edge(TRAY, SHED, "lends"),
  ...Array.from({ length: 13 }, (_, n) => {
    const id = randomUUID();
    return [node(id, `Feed ${n + 1}`, 800, n * 100), edge(id, SINK)];
  }).flat(),
];

for (const colorScheme of ["light", "dark"] as const) {
  test(`on a phone in the ${colorScheme} theme, what is left out is said and listed by a tap`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await openRack(page, seed, TRAY, OUTSIDE);
    const note = page.getByRole("button", { name: "1 connection of Tray itself is not shown here" });
    const panel = page.getByRole("complementary");
    const listed = panel.getByRole("list", { name: "Connections" }).getByRole("button", { name: /^(From|To)/ });

    expect((await note.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectAccessible(page);
    await note.tap();
    await expect(listed).toHaveCount(1);
    await panel.getByRole("button", { name: "Close" }).tap();

    await page.getByRole("button", { name: "Zoom to fit" }).tap();
    await card(page, "2 more, outside Tray").tap();
    await expect(listed).toHaveCount(2);
    await expectAccessible(page);
  });
}

const wifi: Operation = {
  op: "addEdge",
  edge: { id: randomUUID(), sourceId: SHED, targetId: SINK, type: "wi-fi", name: "", color: null, pattern: null, properties: {} },
};

test("on a phone the notes have one size of text and one height", async ({ page, seed }) => {
  const model = await openRack(page, seed, TRAY, [...OUTSIDE, wifi]);
  await page.evaluate((key) => localStorage.setItem(key, '["wi-fi"]'), `strata:hidden-types:${model}`);
  await page.reload();
  const said = page.locator("[data-layer-notes]").getByText("wi-fi hidden");
  const all = page.getByRole("button", { name: "Show all" });
  const own = page.getByRole("button", { name: "1 connection of Tray itself is not shown here" });

  const size = (element: Element) => getComputedStyle(element).fontSize;
  expect(await all.evaluate(size)).toBe(await said.evaluate(size));
  expect(await own.evaluate(size)).toBe(await said.evaluate(size));
  const [hidden, mine, button] = await Promise.all([said.locator("..").boundingBox(), own.boundingBox(), all.boundingBox()]);
  expect(hidden!.height).toBe(mine!.height);
  expect(button!.height).toBeGreaterThanOrEqual(44);
});
