// The cards for what is outside a layer: what a click, a double click, the keys, the menu and a drag do to them.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import type { Seeding } from "./rack.ts";
import { card, ID, node, openRack, RACK } from "./rack.ts";

const DISK = randomUUID();
/** The rack, with something in the Backup, which is outside the Server. */
const OPERATIONS = [...RACK, node(DISK, "Disk", 0, 0, ID.backup)];
const BACKUP = "Backup, 1 inside, outside Server";

const layer = (model: string, node?: string) => new RegExp(`/models/${model}${node ? `/${node}` : ""}$`);
const panel = (page: Page) => page.getByRole("complementary");
const selected = (page: Page) => page.locator(".react-flow__node.selected");
const view = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");
const said = (page: Page) => page.getByText("Backup is outside this layer");

const open = (page: Page, seed: Seeding) => openRack(page, seed, ID.server, OPERATIONS);
const nameOfBackup = async (seed: Seeding, model: string) =>
  (await seed.read(model)).nodes.find(({ id }) => id === ID.backup)!.name;

async function middle(locator: Locator) {
  const { x, y, width, height } = (await locator.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
}

/** Two clicks as far apart as a person's, which leaves time for something to happen between them. */
async function doubleClick(target: Locator): Promise<void> {
  const page = target.page();
  const { x, y } = await middle(target);
  await page.mouse.click(x, y);
  await page.waitForTimeout(150);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}

async function drag(page: Page, from: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 5 });
  await page.mouse.move(from.x + 120, from.y + 80, { steps: 5 });
  await page.mouse.up();
}

const WAYS: [string, (page: Page, outside: Locator) => Promise<void>][] = [
  ["a double click", (_, outside) => doubleClick(outside)],
  ["Enter", async (_, outside) => (await outside.focus(), outside.press("Enter"))],
  ["O", async (_, outside) => (await outside.focus(), outside.press("o"))],
  [
    "Open in its menu",
    async (page, outside) => {
      await outside.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Open" }).click();
    },
  ],
  ["Open in the panel", async (page, outside) => (await outside.click(), panel(page).getByRole("button", { name: "Open · 1 inside" }).click())],
  ["N inside", (_, outside) => outside.getByRole("button", { name: "1 inside" }).click()],
];

for (const [how, act] of WAYS) {
  test(`${how} opens an outside card itself`, async ({ page, seed }) => {
    const model = await open(page, seed);

    await act(page, card(page, BACKUP));

    await expect(page).toHaveURL(layer(model, ID.backup));
    await expect(card(page, "Disk")).toBeVisible();
    await expect(selected(page)).toHaveCount(0);
  });
}

test("an outside card with nothing in it opens too, and says so", async ({ page, seed }) => {
  const model = await open(page, seed);

  await doubleClick(card(page, "Laptop, outside Server"));

  await expect(page).toHaveURL(layer(model, ID.laptop));
  await expect(page.getByText("Nothing is inside Laptop yet.")).toBeVisible();
});

for (const from of ["its menu", "the panel"]) {
  test(`Show where it is, in ${from}, goes to the layer that holds it with it selected`, async ({ page, seed }) => {
    const model = await open(page, seed);

    if (from === "its menu") {
      await card(page, BACKUP).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Show where it is" }).click();
    } else {
      await card(page, BACKUP).click();
      await panel(page).getByRole("button", { name: "Show where it is" }).click();
    }

    await expect(page).toHaveURL(layer(model));
    await expect(card(page, "Backup, 1 inside")).toHaveClass(/selected/);
    await expect(card(page, "Backup, 1 inside")).toBeFocused();
  });
}

test("a click shows its details, and an edit there is saved and undone in one step", async ({ page, seed }) => {
  const model = await open(page, seed);
  await card(page, "Web app").click();
  await expect(panel(page)).toBeVisible();
  const before = await card(page, BACKUP).locator(".strata-card").evaluate((it) => getComputedStyle(it).boxShadow);

  await card(page, BACKUP).click();

  const name = panel(page).getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toHaveValue("Backup");
  await expect(page).toHaveURL(layer(model, ID.server));
  // Looked at, which is marked, and not selected.
  await expect(selected(page)).toHaveCount(0);
  expect(await card(page, BACKUP).locator(".strata-card").evaluate((it) => getComputedStyle(it).boxShadow)).not.toBe(before);
  for (const offered of ["Open · 1 inside", "Show where it is", "Connect to…"]) {
    await expect(panel(page).getByRole("button", { name: offered })).toBeVisible();
  }
  for (const absent of ["Delete", "Duplicate", "Move into…", "Move out"]) {
    await expect(panel(page).getByRole("button", { name: absent, exact: true })).toHaveCount(0);
  }
  await expectAccessible(page);

  await name.fill("Vault");
  await name.press("Enter");
  await expect.poll(() => nameOfBackup(seed, model)).toBe("Vault");
  await card(page, "Vault, 1 inside, outside Server").press("ControlOrMeta+z");

  await expect.poll(() => nameOfBackup(seed, model)).toBe("Backup");
  await expect(name).toHaveValue("Backup");
  // It is what the panel shows, so there is nowhere to offer to go.
  await expect(page.getByRole("button", { name: "Go there" })).toHaveCount(0);
});

test("a name half typed is saved when another outside card is clicked", async ({ page, seed }) => {
  const model = await open(page, seed);
  await card(page, BACKUP).click();
  await panel(page).getByRole("textbox", { name: "Name", exact: true }).fill("Vault");

  await card(page, "Laptop, outside Server").click();

  await expect(panel(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Laptop");
  await expect.poll(() => nameOfBackup(seed, model)).toBe("Vault");
});

test("a name half typed is saved when a card of the layer is clicked", async ({ page, seed }) => {
  const model = await open(page, seed);
  await card(page, BACKUP).click();
  await panel(page).getByRole("textbox", { name: "Name", exact: true }).fill("Vault");

  await card(page, "Web app").click();

  await expect(panel(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Web app");
  await expect.poll(() => nameOfBackup(seed, model)).toBe("Vault");
});

for (const [how, operations, told] of [
  ["deleted", [{ op: "removeNode", id: ID.backup }], true],
  ["moved into this layer", [{ op: "updateNode", id: ID.backup, set: { parentId: ID.server, x: 320, y: 0 } }], false],
] as const) {
  test(`a name half typed when the node is ${how} elsewhere is ${told ? "said to be lost" : "saved"}`, async ({ page, seed }) => {
    const model = await open(page, seed);
    await card(page, BACKUP).click();
    await panel(page).getByRole("textbox", { name: "Name", exact: true }).fill("Vault");

    await seed.change(model, [...operations]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(card(page, BACKUP)).toHaveCount(0);
    if (told) await expect(page.getByText("It has been deleted.")).toBeVisible();
    else await expect.poll(() => nameOfBackup(seed, model)).toBe("Vault");
  });
}

for (const [how, end] of [
  ["a click on nothing", (page: Page) => page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } })],
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["closing the panel", (page: Page) => panel(page).getByRole("button", { name: "Close" }).click()],
] as const) {
  test(`${how} ends the look`, async ({ page, seed }) => {
    await open(page, seed);
    const ring = () => card(page, BACKUP).locator(".strata-card").evaluate((it) => getComputedStyle(it).boxShadow);
    const plain = await ring();
    await card(page, BACKUP).click();
    await expect(panel(page)).toBeVisible();

    await end(page);

    await expect(panel(page)).toHaveCount(0);
    await expect.poll(ring).toBe(plain);
  });
}

test("a selection ends the look", async ({ page, seed }) => {
  await open(page, seed);
  await card(page, BACKUP).click();
  await expect(panel(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Backup");

  await card(page, "Web app").click();
  await expect(panel(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Web app");
  await page.keyboard.press("Escape");

  await expect(panel(page)).toHaveCount(0);
});

for (const [how, operations] of [
  ["deleted", [{ op: "removeNode", id: ID.backup }]],
  ["moved into this layer", [{ op: "updateNode", id: ID.backup, set: { parentId: ID.server, x: 320, y: 0 } }]],
] as const) {
  test(`the look ends when the node is ${how} elsewhere`, async ({ page, seed }) => {
    const model = await open(page, seed);
    await card(page, BACKUP).click();
    await panel(page).getByRole("textbox", { name: "Name", exact: true }).focus();

    await seed.change(model, [...operations]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(panel(page)).toHaveCount(0);
    await expect(card(page, BACKUP)).toHaveCount(0);
  });
}

test("Space looks at an outside card as a click does", async ({ page, seed }) => {
  const model = await open(page, seed);
  await card(page, BACKUP).focus();

  await page.keyboard.press("Space");

  await expect(panel(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Backup");
  await expect(page).toHaveURL(layer(model, ID.server));
});

for (const key of ["Delete", "Backspace", "m", "ControlOrMeta+d"]) {
  for (const held of ["looked at", "focused"]) {
    test(`${key} on an outside card ${held} says that it is outside, and changes nothing`, async ({ page, seed }) => {
      const model = await open(page, seed);
      if (held === "looked at") await card(page, BACKUP).click();
      else await card(page, BACKUP).focus();
      if (held === "looked at") await expect(panel(page)).toBeVisible();

      await page.keyboard.press(key);

      await expect(said(page)).toBeVisible();
      expect((await seed.read(model)).revision).toBe(1);
      await expect(page.getByRole("dialog", { name: /^(Move|Delete)/ })).toHaveCount(0);
      await page.getByRole("button", { name: "Show where it is" }).last().click();
      await expect(page).toHaveURL(layer(model));
      await expect(card(page, "Backup, 1 inside")).toHaveClass(/selected/);
    });
  }
}

test("a drag that starts on an outside card moves neither card nor view", async ({ page, seed }) => {
  const model = await open(page, seed);
  const outside = card(page, BACKUP);
  await expect(outside).toHaveCSS("cursor", "pointer");
  const [before, seen] = [await outside.boundingBox(), await view(page)];

  await drag(page, await middle(outside));

  expect(await view(page)).toBe(seen);
  expect(await outside.boundingBox()).toEqual(before);
  expect((await seed.read(model)).revision).toBe(1);
});

/** A drag of 60 px that begins and ends on the same card. */
async function shortDrag(page: Page, on: Locator): Promise<void> {
  const { x, y } = await middle(on);
  await page.mouse.move(x - 30, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y, { steps: 5 });
  await page.mouse.up();
}

for (const from of ["its middle", "N inside"]) {
  test(`a drag from ${from} let go on the same card is not a click`, async ({ page, seed }) => {
    // Narrow enough for the panel to move the view if it opened.
    await page.setViewportSize({ width: 1000, height: 800 });
    const model = await open(page, seed);
    const outside = card(page, BACKUP);
    const seen = await view(page);

    if (from === "its middle") await shortDrag(page, outside);
    else {
      const { x, y } = await middle(outside.getByRole("button", { name: "1 inside" }));
      await page.mouse.move(x - 20, y);
      await page.mouse.down();
      await page.mouse.move(x + 15, y, { steps: 5 });
      await page.mouse.up();
    }

    // As long as the panel waits for a second click, and more.
    await page.waitForTimeout(800);
    await expect(panel(page)).toHaveCount(0);
    expect(await view(page)).toBe(seen);
    await expect(page).toHaveURL(layer(model, ID.server));
  });
}

for (const key of ["Enter", "Space"]) {
  test(`${key} on N inside opens the node after the mouse was pressed elsewhere`, async ({ page, seed }) => {
    const model = await open(page, seed);
    const { x, y } = (await page.locator(".react-flow").boundingBox())!;
    await page.mouse.click(x + 60, y + 60);

    await card(page, BACKUP).getByRole("button", { name: "1 inside" }).focus();
    await page.keyboard.press(key);

    await expect(page).toHaveURL(layer(model, ID.backup));
  });
}

test("a drag from an outside card let go on empty canvas changes nothing", async ({ page, seed }) => {
  await open(page, seed);
  await card(page, BACKUP).click();
  await expect(panel(page)).toBeVisible();
  // Once the panel has made its room.
  await page.waitForTimeout(800);
  const seen = await view(page);
  const { x, y } = (await page.locator(".react-flow").boundingBox())!;

  await page.mouse.move(...(Object.values(await middle(card(page, BACKUP))) as [number, number]));
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 60, { steps: 5 });
  await page.mouse.up();

  await page.waitForTimeout(500);
  await expect(panel(page)).toBeVisible();
  expect(await view(page)).toBe(seen);
});

test("a drag that starts on N more moves nothing, and the wheel still zooms over it", async ({ page, seed }) => {
  const tray = randomUUID();
  const sink = randomUUID();
  const feeds = Array.from({ length: 13 }, (_, n) => {
    const id = randomUUID();
    return [
      node(id, `Feed ${n + 1}`, 800, n * 100),
      { op: "addEdge" as const, edge: { id: randomUUID(), sourceId: id, targetId: sink, type: "", name: "", color: null, pattern: null, properties: {} } },
    ];
  }).flat();
  await openRack(page, seed, tray, [node(tray, "Tray", 0, 0), node(sink, "Sink", 0, 0, tray), ...feeds]);
  await page.getByRole("button", { name: "Zoom to fit" }).click();
  await page.waitForTimeout(500);
  const more = card(page, "2 more, outside Tray");
  await expect(more).toHaveCSS("cursor", "pointer");
  const seen = await view(page);

  await drag(page, await middle(more));
  await shortDrag(page, more);
  await page.waitForTimeout(800);
  await expect(panel(page)).toHaveCount(0);
  expect(await view(page)).toBe(seen);

  const at = await middle(more);
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => view(page)).not.toBe(seen);
});

test("outside cards are round and filled, with no border or shadow, and their text is easy to read", async ({ page, seed }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, seed);
    const shown = card(page, BACKUP).locator(".strata-card");
    const style = await shown.evaluate((it) => {
      const { borderTopColor, borderRadius, boxShadow, backgroundColor, color } = getComputedStyle(it);
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const luminance = (of: string) => {
        canvas.fillStyle = of;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).map((part) => {
          const value = part / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const [one, other] = [luminance(color), luminance(backgroundColor)].sort((a, b) => b - a);
      return { borderTopColor, borderRadius, boxShadow, contrast: (one! + 0.05) / (other! + 0.05) };
    });
    expect(style.borderTopColor).toBe("rgba(0, 0, 0, 0)");
    expect(Number.parseFloat(style.borderRadius)).toBeGreaterThanOrEqual(32);
    expect(style.boxShadow).toBe("none");
    expect(style.contrast).toBeGreaterThanOrEqual(4.5);
    await expect(card(page, BACKUP)).toHaveCSS("border-radius", "999px");
    await expectAccessible(page);
  }
});

// The first of the two clicks asks for the panel, which would open over the card before the second.
test("a double click opens an outside card that the panel would cover", async ({ page, seed }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  const model = await open(page, seed);
  const outside = card(page, BACKUP);
  const [shown, canvas] = [(await outside.boundingBox())!, (await page.locator("[data-canvas]").boundingBox())!];
  expect(shown.x + shown.width).toBeGreaterThan(canvas.x + canvas.width - 320);

  await doubleClick(outside);

  await expect(page).toHaveURL(layer(model, ID.backup));
});
