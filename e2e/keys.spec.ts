// That keys meant for a dialog or menu never act on the canvas, from the moment it is asked for until it is gone.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { seeded } from "./perf/seed.ts";
import { card, cards, ID, openRack } from "./rack.ts";
import type { Seeding } from "./rack.ts";

const searchDialog = (page: Page) => page.getByRole("dialog", { name: "Search" });
const combobox = (page: Page) => page.getByRole("combobox");
const selected = (page: Page) => page.locator(".react-flow__node.selected");
const revision = async (seed: Seeding, model: string) => (await seed.read(model)).revision;

test("Cmd+K pressed the instant after a right-click opens nothing over the menu", async ({ page, seed }) => {
  await openRack(page, seed);

  for (let run = 0; run < 5; run += 1) {
    await card(page, "Laptop").click({ button: "right" });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(searchDialog(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(searchDialog(page)).toHaveCount(0);
  }
});

for (const [keys, what] of [
  ["ControlOrMeta+k", "Cmd+K"],
  ["/", "a slash"],
] as const) {
  test(`letters typed with no wait after ${what} all go into the search field`, async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await card(page, "Laptop").click();

    for (let run = 0; run < 5; run += 1) {
      await page.keyboard.press(keys);
      await page.keyboard.type("nuc");
      await expect(combobox(page)).toHaveValue("nuc");
      await page.keyboard.press("Escape");
      await expect(searchDialog(page)).toHaveCount(0);
    }

    await expect(cards(page)).toHaveCount(4);
    expect(await revision(seed, model)).toBe(1);
  });
}

/**
 * Presses the keys that ask for a dialog, and a letter the moment after, before anything else can run. Both are sent
 * from inside the page: keys sent one by one from outside arrive whenever they do, which proves nothing.
 */
const typedAtOnce = (page: Page, key: string, ctrlKey: boolean) =>
  page.evaluate(
    async ({ key, ctrlKey }) => {
      const press = (init: KeyboardEventInit) =>
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      press({ key, ctrlKey });
      await Promise.resolve();
      await Promise.resolve();
      const taken = !press({ key: "n" });
      return { into: document.activeElement!.tagName, taken };
    },
    { key, ctrlKey },
  );

for (const size of [500, 10_000]) {
  test(`in a model of ${size} nodes, a letter right after M, C or Cmd+K is not a command`, async ({ page, seed }) => {
    test.setTimeout(120_000);
    const { id } = await seed.model("Large");
    // 500 at the top, which is what a layer is made for, and the rest inside them.
    const operations = seeded(size, 0).map((operation, index) =>
      operation.op === "addNode" && index >= 500
        ? { ...operation, node: { ...operation.node, parentId: `00000000-0000-4000-8000-${(index % 500).toString(16).padStart(12, "0")}` } }
        : operation,
    );
    await seed.change(id, operations);
    await page.goto(`/models/${id}`);
    await expect(cards(page)).toHaveCount(500, { timeout: 60_000 });
    await cards(page).first().click();
    await expect(selected(page)).toHaveCount(1);

    for (const [key, ctrlKey] of [["m", false], ["c", false], ["k", true]] as const) {
      expect(await typedAtOnce(page, key, ctrlKey), key).toEqual({ into: "INPUT", taken: false });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(cards(page)).toHaveCount(500);
    }
    expect(await revision(seed, id)).toBe(1);
  });
}

test("a dialog that is fading out does not swallow keys", async ({ page, seed }) => {
  await openRack(page, seed);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(combobox(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");

  await expect(cards(page)).toHaveCount(5);
});

test("Escape that closes search leaves the selection as it was", async ({ page, seed }) => {
  await openRack(page, seed);
  await card(page, "Laptop").click();

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("Escape");

  await expect(searchDialog(page)).toHaveCount(0);
  await expect(card(page, "Laptop")).toHaveClass(/selected/);
  await expect(card(page, "Laptop")).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 700 } });

  test("the panel is no dialog: shortcuts work beside it", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Laptop").click();
    await expect(page.getByRole("complementary")).toBeVisible();

    await page.keyboard.press("n");

    await expect(cards(page)).toHaveCount(5);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(searchDialog(page)).toBeVisible();
  });
});

const goThere = (page: Page) => page.getByRole("button", { name: "Go there" });
const gone = (page: Page) => page.getByText("It is no longer there.");
const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("Go there after a move says so when what moved has been deleted", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await card(page, "Router").click();
  await page.keyboard.press("m");
  await page.getByRole("option", { name: /^Rack/ }).click();
  await expect(goThere(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await seed.change(model, [{ op: "removeNode", id: ID.router }]);
  await refresh(page);
  await expect(card(page, "Rack, 2 inside")).toBeVisible();

  await goThere(page).click();

  await expect(gone(page)).toBeVisible();
});

test("Go there after a connection says so when it has been deleted", async ({ page, seed }) => {
  const model = await openRack(page, seed, ID.rack);
  // From a stand-in to something else outside, which this layer does not draw.
  await card(page, "Router, outside Rack").focus();
  await page.keyboard.press("c");
  await page.getByRole("combobox").fill("backup");
  await page.keyboard.press("Enter");
  await expect(goThere(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  const made = (await seed.read(model)).edges.find((edge) => edge.sourceId === ID.router && edge.targetId === ID.backup)!;
  await seed.change(model, [{ op: "removeEdge", id: made.id }]);
  await refresh(page);
  await page.waitForTimeout(500);

  await goThere(page).click();

  await expect(gone(page)).toBeVisible();
});
