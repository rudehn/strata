// How connections look: by their type until someone chooses, chosen in the panel, and listed as the key to the picture.
import { randomUUID } from "node:crypto";
import { EDGE_COLORS, EDGE_PATTERNS } from "@strata/core";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import type { Seeding } from "./rack.ts";

const [WEB, API, LEDGER, MAIL, SHOP] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const PARTS = Array.from({ length: 7 }, () => randomUUID());

const node = (id: string, name: string, x: number, y: number, parentId: string | null = null): Operation => ({
  op: "addNode",
  node: { id, parentId, type: "", name, description: "", properties: {}, x, y, width: 184, height: 64 },
});
const edge = (sourceId: string, targetId: string, type: string, name = ""): Operation => ({
  op: "addEdge",
  edge: { id: randomUUID(), sourceId, targetId, type, name, color: null, pattern: null, properties: {} },
});

/** The same again under ids of their own, for a second model: ids are the database's to keep apart. */
function fresh(operations: Operation[]): Operation[] {
  const ids = new Map<string, string>();
  const own = (id: string) => ids.get(id) ?? ids.set(id, randomUUID()).get(id)!;
  return operations.map((operation) => {
    if (operation.op === "addNode") {
      const { id, parentId } = operation.node;
      return { ...operation, node: { ...operation.node, id: own(id), parentId: parentId && own(parentId) } };
    }
    if (operation.op !== "addEdge") return operation;
    const { id, sourceId, targetId } = operation.edge;
    return { ...operation, edge: { ...operation.edge, id: own(id), sourceId: own(sourceId), targetId: own(targetId) } };
  });
}

/** Web calls API and publishes to Mail, API writes to Ledger, and Shop, which holds seven parts, feeds each of them. */
const MODEL: Operation[] = [
  node(WEB, "Web", 0, 0),
  node(API, "API", 400, 0),
  node(LEDGER, "Ledger", 800, 0),
  node(MAIL, "Mail", 400, 240),
  node(SHOP, "Shop", 0, 240),
  ...PARTS.map((id, i) => node(id, `Part ${i + 1}`, (i % 4) * 240, Math.floor(i / 4) * 120, SHOP)),
  ...PARTS.map((id) => edge(WEB, id, "serves")),
  edge(WEB, API, "calls"),
  edge(API, LEDGER, "calls"),
  edge(WEB, MAIL, "publishes"),
];

async function open(page: Page, seed: Seeding, operations: Operation[] = MODEL): Promise<string> {
  const { id } = await seed.model("Looks");
  await seed.change(id, operations);
  await page.goto(`/models/${id}`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return id;
}

const connection = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const calls = (page: Page) => connection(page, "Connection from Web to API: calls");
const strokes = (page: Page, name: string) => connection(page, name).locator(".react-flow__edge-path");
const panel = (page: Page) => page.getByRole("complementary");
const field = (page: Page, label: "Color" | "Pattern") => panel(page).getByRole("button", { name: new RegExp(`^${label} `) });
const status = (page: Page) => page.getByRole("main").getByRole("status");

async function choose(page: Page, label: "Color" | "Pattern", option: string): Promise<void> {
  await field(page, label).click();
  await page.getByRole("menuitemradio", { name: option }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

const look = (page: Page, name: string) =>
  strokes(page, name)
    .first()
    .evaluate((path) => {
      const { stroke, strokeDasharray, strokeWidth } = getComputedStyle(path);
      return { color: path.getAttribute("data-color"), pattern: path.getAttribute("data-pattern"), stroke, strokeDasharray, strokeWidth };
    });

/** Selects a line by the keyboard, as some are short enough to lie under their own names. */
async function select(page: Page, name: string): Promise<void> {
  await connection(page, name).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
}

const saved = async (seed: Seeding, id: string, type: string) =>
  (await seed.read(id)).edges.filter((each) => each.type === type).map(({ color, pattern }) => ({ color, pattern }));

test("the types most used each get a look, and the list of them is the key to it", async ({ page, seed }) => {
  await open(page, seed);

  expect(await look(page, "Connections from Web to Shop: serves ×7")).toMatchObject({ color: "teal", pattern: "solid", strokeWidth: "1.9px" });
  expect(await look(page, "Connection from Web to API: calls")).toMatchObject({ color: "orange", strokeDasharray: "7px, 4px" });
  expect(await look(page, "Connection from Web to Mail: publishes")).toMatchObject({ color: "violet", strokeDasharray: "1.5px, 4px" });

  await page.getByRole("button", { name: "Connections" }).click();
  const list = page.getByRole("list", { name: "Types shown" });
  await expect(list.getByRole("listitem")).toHaveText([/serves/, /calls/, /publishes/]);
  const samples = await list.locator(".strata-line").evaluateAll((paths) => paths.map((path) => `${path.getAttribute("data-color")} ${path.getAttribute("data-pattern")}`));
  expect(samples).toEqual(["teal solid", "orange dashed", "violet dotted"]);
  await expectAccessible(page);
});

test("the list explains the double line where the layer has one, also of one type that looks different", async ({ page, seed }) => {
  await open(page, seed);
  const list = page.getByRole("dialog", { name: "Connections" });
  const key = list.getByText("Several kinds together");
  await page.getByRole("button", { name: "Connections" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(key).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.keyboard.press("Escape");

  // All of one type still, but one of the seven is red.
  const red = MODEL.map((operation) =>
    operation.op === "addEdge" && operation.edge.targetId === PARTS[0]
      ? { op: operation.op, edge: { ...operation.edge, id: randomUUID(), color: "red" as const } }
      : operation,
  );
  await open(page, seed, fresh(red));
  await page.getByRole("button", { name: "Connections" }).click();

  await expect(key).toBeVisible();
  // To a screen reader it is no type, and says what it is.
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.locator("p", { hasText: "Several kinds together" })).toHaveText("Double line: Several kinds together");
  const lefts = await list.locator("svg.strata-sample").evaluateAll((samples) => samples.map((it) => it.getBoundingClientRect().x));
  expect(lefts).toHaveLength(4);
  expect(new Set(lefts).size).toBe(1);
  await expectAccessible(page);
});

test("the menu buttons' words start where the Type field's do", async ({ page, seed }) => {
  await open(page, seed);
  await select(page, "Connection from Web to API: calls");

  const type = await panel(page)
    .getByRole("combobox", { name: "Type" })
    .evaluate((input) => input.getBoundingClientRect().x + parseFloat(getComputedStyle(input).paddingLeft) + parseFloat(getComputedStyle(input).borderLeftWidth));
  const color = (await field(page, "Color").locator("svg.strata-sample").boundingBox())!;

  expect(color.x).toBeCloseTo(type, 0);
});

test("a color chosen for a line of seven is all seven's, one change that one undo takes back", async ({ page, seed }) => {
  const id = await open(page, seed);
  await select(page, "Connections from Web to Shop: serves ×7");
  await expect(field(page, "Color")).toHaveAccessibleName("Color Automatic (teal)");

  await choose(page, "Color", "Violet");

  await expect(status(page)).toHaveText("Saved");
  expect(await saved(seed, id, "serves")).toEqual(Array(7).fill({ color: "violet", pattern: null }));
  expect((await seed.read(id)).revision).toBe(2);
  await expect(strokes(page, "Connections from Web to Shop: serves ×7")).toHaveAttribute("data-color", "violet");

  await choose(page, "Color", "Automatic (teal)");
  await expect.poll(() => saved(seed, id, "serves")).toEqual(Array(7).fill({ color: null, pattern: null }));

  await choose(page, "Color", "Red");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(seed, id, "serves")).toEqual(Array(7).fill({ color: null, pattern: null }));
});

test("a chosen look stays through a reload and a change of type, chosen by the keyboard", async ({ page, seed }) => {
  const id = await open(page, seed);
  await select(page, "Connection from Web to API: calls");
  await field(page, "Pattern").focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitemradio", { name: "Dash-dot" }).focus();
  await page.keyboard.press("Enter");
  await expect(field(page, "Pattern")).toBeFocused();
  await expect(field(page, "Pattern")).toHaveAccessibleName("Pattern Dash-dot");
  await choose(page, "Color", "Green");

  const type = panel(page).getByRole("combobox", { name: "Type" });
  await type.fill("publishes");
  await type.press("Enter");
  await expect(status(page)).toHaveText("Saved");
  await page.reload();

  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  expect(await look(page, "Connection from Web to API: publishes")).toMatchObject({ color: "green", pattern: "dash-dot" });
  expect(await saved(seed, id, "publishes")).toContainEqual({ color: "green", pattern: "dash-dot" });
});

test("the panel says Mixed where several differ, and offers no look while a node is selected too", async ({ page, seed }) => {
  await open(page, seed);
  await select(page, "Connection from Web to API: calls");
  await choose(page, "Color", "Pink");
  await calls(page).focus();
  await page.keyboard.press("Escape");

  await page.keyboard.press("ControlOrMeta+a");
  await expect(panel(page)).toContainText("5 nodes");
  await expect(field(page, "Color")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await select(page, "Connection from Web to API: calls");
  // A level line has no height to click on: its name takes the click for it.
  await page.locator(".strata-edge-name:not(.selected)", { hasText: "calls" }).click({ modifiers: ["Shift"] });
  await expect(field(page, "Color")).toHaveAccessibleName("Color Mixed");
  await expect(field(page, "Pattern")).toHaveAccessibleName("Pattern Automatic (dashed)");
  await expectAccessible(page);
  await field(page, "Color").click();
  // A menu opens over the page, outside its landmarks.
  await expectAccessible(page, ["region"]);
});

test("a line of unlike connections is a gray double one, and selected it is blue and wider in its own pattern", async ({ page, seed }) => {
  await open(page, seed, [...MODEL, edge(WEB, PARTS[0]!, "calls")]);
  const both = "Connections from Web to Shop: serves ×7, calls";
  await expect(strokes(page, both)).toHaveAttribute("data-double", "true");
  await expect(connection(page, both).locator(".strata-line-between")).toHaveCount(1);
  const gray = await look(page, both);
  await select(page, both);
  const blue = await look(page, both);
  expect([gray.strokeWidth, blue.strokeWidth]).toEqual(["4.5px", "6px"]);
  expect(blue.stroke).not.toBe(gray.stroke);

  const before = await look(page, "Connection from Web to Mail: publishes");
  await select(page, "Connection from Web to Mail: publishes");
  const after = await look(page, "Connection from Web to Mail: publishes");

  expect(after.strokeDasharray).toBe(before.strokeDasharray);
  expect(after.stroke).not.toBe(before.stroke);
  expect(parseFloat(after.strokeWidth)).toBeGreaterThan(parseFloat(before.strokeWidth));
});

test("a pattern goes on evenly past the gaps where a line passes under cards", async ({ page, seed }) => {
  const [from, to, one, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await open(page, seed, [
    node(from, "From", 0, 0),
    node(to, "To", 800, 0),
    ...[-216, -144, -72, 0, 72, 144, 216].map((y, i) => node(randomUUID(), `Wall ${i + 1}`, 400, y)),
    edge(from, to, "a"),
    // A type used more, so that this one has a pattern.
    node(one, "One", 0, 480),
    node(other, "Other", 400, 480),
    edge(one, other, "b"),
    edge(one, other, "b"),
  ]);
  // One path, however many gaps.
  const line = strokes(page, "Connection from From to To: a");
  await expect(line).toHaveCount(1);
  await expect(line).toHaveAttribute("marker-end", "url(#strata-arrow-orange)");

  const { d, dashes } = await line.evaluate((path) => ({
    d: path.getAttribute("d")!,
    dashes: getComputedStyle(path).strokeDasharray,
  }));
  expect(dashes).toBe("7px, 4px");
  const parts = d.split("M").slice(1).map((part) => (part.match(/-?[\d.]+/g) ?? []).map(Number));
  const [start, end] = [parts[0]![0]!, parts.at(-1)!.at(-2)!];
  // A straight and level line, so how far along it a part starts is how far right it starts. The browser begins a dash
  // there, which has to be where one falls in the pattern of the whole line, or within one that is already begun.
  const inDash = parts.map(([x]) => (x! - start + 0.01) % 11 < 7.02);
  expect(parts.length).toBeGreaterThan(1);
  expect(inDash).not.toContain(false);
  expect(end - start).toBeGreaterThan(600);
});

/** The contrast of two colors as the browser gives them. */
function contrast(a: string, b: string): number {
  const light = (rgb: string) => {
    const [r, g, bl] = rgb.match(/[\d.]+/g)!.map((part) => {
      const value = Number(part) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`every color stands out from the canvas in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, seed);

    // The arrowheads are one of each color, filled as their lines are drawn.
    const { ground, fills } = await page.evaluate(() => ({
      ground: getComputedStyle(document.querySelector(".react-flow")!).backgroundColor,
      fills: [...document.querySelectorAll("marker[data-color]")].map((marker) => [
        marker.getAttribute("data-color")!,
        getComputedStyle(marker.querySelector("path")!).fill,
      ]),
    }));

    expect(fills.map(([color]) => color)).toEqual([...EDGE_COLORS]);
    expect(new Set(fills.map(([, fill]) => fill)).size).toBe(EDGE_COLORS.length);
    for (const [color, fill] of fills) expect(contrast(fill!, ground), color).toBeGreaterThanOrEqual(3);
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`a look is chosen by touch in the ${colorScheme} theme`, async ({ page, seed }) => {
      await page.emulateMedia({ colorScheme });
      const id = await open(page, seed);
      await zoomToFit(page);
      await connection(page, "Connection from Web to Mail: publishes").locator(".react-flow__edge-interaction").tap({ force: true });
      await expect(panel(page)).toBeVisible();

      await field(page, "Pattern").tap();
      await expect(page.getByRole("menuitemradio")).toHaveCount(EDGE_PATTERNS.length + 1);
      await expectAccessible(page, ["region"]);
      await page.getByRole("menuitemradio", { name: "Long-dashed" }).tap();

      await expect.poll(() => saved(seed, id, "publishes")).toEqual([{ color: null, pattern: "long-dashed" }]);
      await expect(field(page, "Pattern")).toHaveAccessibleName("Pattern Long-dashed");
    });
  }
});
