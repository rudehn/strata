// An open proposal drawn over the canvas, as the scripted language model makes it.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { finger } from "./finger.ts";
import { atRest, expect, expectAccessible, test, zoomToFit } from "./fixtures.ts";
import type { Language } from "./language.ts";
import type { Seeding } from "./rack.ts";
import { ask, chatButton, conversation, field, panel } from "./chatting.ts";

const [RACK, DISK, ROUTER, PRINTER, LAMP, SCANNER] = Array.from({ length: 6 }, () => randomUUID());
const [FEEDS, SERVES, SCANS] = Array.from({ length: 3 }, () => randomUUID());

const node = (id: string, name: string, x: number, y: number, parentId: string | null = null, type = ""): Operation => ({
  op: "addNode",
  node: { id, parentId, type, name, description: "", properties: {}, x, y, width: 184, height: 64 },
});
const edge = (id: string, sourceId: string, targetId: string, name: string): Operation => ({
  op: "addEdge",
  edge: { id, sourceId, targetId, type: "network", name, color: null, pattern: null, properties: {} },
});

const MODEL: Operation[] = [
  node(RACK!, "Rack", 0, 0),
  node(DISK!, "Main disk", 0, 0, RACK),
  node(ROUTER!, "Router", 400, 0),
  node(PRINTER!, "Printer", 800, 0),
  node(LAMP!, "Lamp", 400, 240),
  node(SCANNER!, "Scanner", 800, 240),
  edge(FEEDS!, ROUTER!, RACK!, "feeds"),
  edge(SERVES!, ROUTER!, PRINTER!, "serves"),
  edge(SCANS!, PRINTER!, SCANNER!, "scans for"),
];

/** One of each thing a proposal can do. */
const CHANGES = [
  { do: "add_node", as: "new:backup", inside: null, name: "Backup box", type: "server", x: 0, y: 240 },
  { do: "add_node", as: "new:cold", inside: "new:backup", name: "Cold disk", x: 0, y: 0 },
  { do: "add_node", as: "new:tape", inside: "new:backup", name: "Tape drive", x: 400, y: 0 },
  { do: "connect", from: "new:cold", to: "new:tape", name: "copies to" },
  { do: "connect", from: ROUTER, to: "new:backup", name: "backs up to" },
  { do: "change_node", node: PRINTER, type: "laser" },
  { do: "move_node", node: LAMP, x: 400, y: 400 },
  { do: "move_node", node: DISK, inside: "new:backup", x: 0, y: 160 },
  { do: "remove_node", node: SCANNER },
];

const card = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const group = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const ghosts = (page: Page) => page.locator(".react-flow__node-ghost");
const view = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");

async function open(page: Page, seed: Seeding, layer = "", more: Operation[] = []): Promise<string> {
  const { id } = await seed.model("Workshop");
  await seed.change(id, [...MODEL, ...more]);
  await page.goto(`/models/${id}${layer}`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  // Until the page has heard that there is a chat, A does nothing.
  await expect(chatButton(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return id;
}

/** Has the assistant propose these, and waits for its answer. */
async function propose(page: Page, language: Language, changes: unknown[] = CHANGES, answer = "Proposed."): Promise<void> {
  language.says([{ call: "propose_changes", input: { changes } }], [{ text: answer }]);
  await page.keyboard.press("a");
  await expect(field(page)).toBeFocused();
  await ask(page, "Set up a backup.");
  await expect(conversation(page)).toContainText(answer.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"));
}

/** Waits for the canvas to have the keyboard again, which it gets a moment after the panel has gone. */
async function closePanel(page: Page): Promise<void> {
  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(page.locator("[data-canvas]")).toBeFocused();
}

const BACKUP = "Backup box, server, 3 inside, proposed to be added";

test("puts what would replace a node beside it, not over it", async ({ page, seed, language }) => {
  await open(page, seed);
  await propose(page, language, [
    { do: "remove_node", node: PRINTER },
    { do: "remove_node", node: SCANNER },
    { do: "add_node", as: "new:shelf", inside: null, name: "New shelf" },
  ]);
  const shelf = group(page, "New shelf, proposed to be added");
  await expect(shelf).toBeVisible();
  await closePanel(page);
  await zoomToFit(page);
  await atRest(page);
  const is = (await shelf.boundingBox())!;
  for (const gone of [PRINTER!, SCANNER!]) {
    const was = (await card(page, gone).boundingBox())!;
    const apart = is.x >= was.x + was.width || was.x >= is.x + is.width || is.y >= was.y + was.height || was.y >= is.y + is.height;
    expect(apart, "covers what it would replace").toBe(true);
  }
  await expect(shelf).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: "/tmp/strata-accept/replaced-light.png" });
});

test("draws each kind of change over the model, without the view moving", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await page.keyboard.press("a");
  await expect(field(page)).toBeFocused();
  await page.waitForTimeout(400);
  const before = await view(page);
  const model = await seed.read(id);

  language.says([{ call: "propose_changes", input: { changes: CHANGES } }], [{ text: "Proposed." }]);
  await ask(page, "Set up a backup.");
  await expect(group(page, BACKUP)).toBeVisible();
  await expect(conversation(page)).toContainText("Proposed.");

  expect(await view(page)).toBe(before);
  await expect(group(page, "Printer, proposed to change")).toBeVisible();
  await expect(group(page, "Lamp, proposed to move")).toBeVisible();
  await expect(group(page, "Lamp, where it is proposed to move")).toBeVisible();
  await expect(group(page, "Scanner, proposed to be removed")).toBeVisible();
  await expect(page.getByLabel("Connection from Printer to Scanner: scans for (network), proposed to be removed")).toBeAttached();
  await expect(page.getByLabel("Connection from Router to Backup box: backs up to, proposed to be added")).toBeAttached();
  await expect(page.locator(".strata-proposed-band")).toHaveCount(1);
  expect(await seed.read(id)).toEqual(model);
});

test("leaves the model as it is used: a drag under it saves that move alone", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  await closePanel(page);
  await zoomToFit(page);

  // Held where the copy of the Lamp does not cover it, and dragged under where it lies.
  const box = (await card(page, ROUTER!).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y - 100, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await seed.read(id)).nodes.find((each) => each.id === ROUTER)!.y).toBeLessThan(-40);
  const after = await seed.read(id);
  expect(after.nodes).toHaveLength(6);
  expect(after.edges).toHaveLength(3);
  expect(after.nodes.find((each) => each.id === LAMP)).toMatchObject({ x: 400, y: 240 });
  await expect(group(page, BACKUP)).toBeVisible();
});

test("lets the pointer through, so that a card under a copy is used as ever", async ({ page, seed, language }) => {
  await open(page, seed);
  await propose(page, language, [{ do: "move_node", node: LAMP, x: 400, y: 272 }]);
  await closePanel(page);
  await zoomToFit(page);

  // Where the copy lies on the card.
  const box = (await card(page, LAMP!).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6);

  await expect(card(page, LAMP!)).toHaveClass(/selected/);
});

test("adds nothing under a proposed card that is double-clicked", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  await closePanel(page);
  await zoomToFit(page);

  await group(page, BACKUP).locator(".strata-card").dblclick({ position: { x: 40, y: 12 }, force: true });
  await page.waitForTimeout(500);

  await expect(page.locator(".react-flow__node-card")).toHaveCount(5);
  expect((await seed.read(id)).nodes).toHaveLength(6);
});

test("is left out of Select all and Delete, and takes the keyboard only to be opened", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  await closePanel(page);

  const opener = page.getByRole("button", { name: "Open Backup box, 3 inside" });
  const reached: string[] = [];
  await page.locator("[data-canvas]").focus();
  for (let tab = 0; tab < 20; tab++) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""));
  }
  expect(reached.filter((label) => /proposed (to be added|new place)|where it is proposed/.test(label))).toEqual([]);
  expect(reached).toContain("Open Backup box, 3 inside");
  await expect(opener).toBeVisible();

  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(5);
  await page.keyboard.press("Delete");
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: /^Delete/ }).click();

  await expect.poll(async () => (await seed.read(id)).nodes).toHaveLength(0);
});

test("opens a layer that only it has, to look at, and leaves it when it is gone", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  await closePanel(page);

  const button = page.getByRole("button", { name: "Open Backup box, 3 inside" });
  await button.focus();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { name: "Backup box" })).toBeVisible();
  await expect(page.getByText("Proposed - accept it to edit")).toBeVisible();
  await expect(group(page, "Cold disk, proposed to be added")).toBeVisible();
  await expect(group(page, "Main disk, where it is proposed to move")).toBeVisible();
  await expect(page.getByLabel("Connection from Cold disk to Tape drive: copies to, proposed to be added")).toBeAttached();
  await expect(page.getByRole("button", { name: "Add node" })).toHaveAttribute("aria-disabled", "true");

  // Nothing to edit with: no key and no click adds or changes anything.
  const model = await seed.read(id);
  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("n");
  await page.keyboard.press("e");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.locator(".react-flow__pane").dblclick({ position: { x: 40, y: 300 } });
  await expect(page.locator(".react-flow__node-card")).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
  await expectAccessible(page);

  // A reload comes back to it, with the proposal.
  await page.reload();
  await expect(group(page, "Cold disk, proposed to be added")).toBeVisible();
  expect(await seed.read(id)).toEqual(model);

  await page.keyboard.press("u");
  await expect(group(page, BACKUP)).toBeVisible();
  await button.click();
  await expect(page.getByText("Proposed - accept it to edit")).toBeVisible();

  // Asked from here, the assistant is told that this is what is open.
  language.says([{ text: "Here it is." }]);
  await chatButton(page).click();
  await ask(page, "What is in here?");
  await expect(conversation(page)).toContainText("Here it is.");
  expect(JSON.stringify(language.requests.at(-1)!.body.messages.at(-1))).toContain("Backup box");

  // Gone with the conversation, it leaves to the nearest container that there is.
  await panel(page).getByRole("button", { name: "New conversation" }).click();
  await page.getByRole("button", { name: "Start anew" }).click();
  await expect(page).toHaveURL(new RegExp(`/models/${id}$`));
  await expect(page.getByText("“Backup box” is no longer there")).toBeVisible();
  await expect(ghosts(page)).toHaveCount(0);
});

test("is there again after a reload, and in another tab, without the chat being opened", async ({ page, seed, language }) => {
  await open(page, seed);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(card(other, ROUTER!)).toBeVisible();

  await propose(page, language);
  await expect(group(other, BACKUP)).toBeVisible();

  await page.reload();
  await expect(group(page, BACKUP)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test("goes to what there is only in the proposal from a link in an answer", async ({ page, seed, language }) => {
  await open(page, seed);
  language.says(
    [{ call: "propose_changes", input: { changes: CHANGES } }],
    // The ids are not known until the proposal is made, so the next answer looks them up.
    [{ text: "Done." }],
  );
  await page.keyboard.press("a");
  await ask(page, "Set up a backup.");
  await expect(conversation(page)).toContainText("Done.");
  const result = JSON.stringify(language.requests[1]!.body.messages);
  const short = (name: string) => new RegExp(`([0-9a-f]{8})[^0-9a-f\\n]{0,40}${name}|${name}[^0-9a-f\\n]{0,40}([0-9a-f]{8})`);
  const found = result.match(short("Tape drive"));
  expect(found, result).not.toBeNull();
  const tape = found![1] ?? found![2];

  language.says([{ text: `Look at the [tape drive](node:${tape}).` }]);
  await ask(page, "Where is it?");
  await conversation(page).getByRole("button", { name: "tape drive" }).click();

  await expect(page.getByRole("heading", { name: "Backup box" })).toBeVisible();
  await expect(group(page, "Tape drive, proposed to be added")).toBeInViewport();
});

test("stands in for what a proposed connection leads out to", async ({ page, seed, language }) => {
  await open(page, seed, `/${RACK}`);
  await propose(page, language, [
    { do: "connect", from: DISK, to: PRINTER, name: "reports to" },
    { do: "connect", from: ROUTER, to: DISK, name: "writes to" },
  ]);
  await closePanel(page);
  await zoomToFit(page);

  await expect(group(page, "Printer, outside Rack, for a proposed connection")).toBeVisible();
  await expect(group(page, "Router, outside Rack, for a proposed connection")).toBeVisible();
  await expect(page.locator(".strata-proposed-band")).toHaveCount(2);
  await page.screenshot({ path: "/tmp/strata-proposal/stand-ins-light.png" });
  await expectAccessible(page, ["region"]);
});

/** The one notice there is when the layer that was asked for is not there. */
const lost = (page: Page) => page.getByText("is no longer there");

test("stays in a container that would be removed, and opens one", async ({ page, seed, language }) => {
  const id = await open(page, seed, `/${RACK}`);
  await propose(page, language, [{ do: "remove_node", node: RACK }]);
  await closePanel(page);

  await expect(group(page, "Main disk, proposed to be removed")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rack" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/models/${id}/${RACK}$`));
  await expect(lost(page)).toHaveCount(0);

  await page.keyboard.press("u");
  await expect(group(page, "Rack, 1 inside, proposed to be removed")).toBeVisible();
  await card(page, RACK!).getByRole("button", { name: "1 inside" }).click();
  await expect(page.getByRole("heading", { name: "Rack" })).toBeVisible();
  await expect(group(page, "Main disk, proposed to be removed")).toBeVisible();

  // By its address, and in another tab.
  await page.reload();
  await expect(group(page, "Main disk, proposed to be removed")).toBeVisible();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(group(other, "Main disk, proposed to be removed")).toBeVisible();
  await expect(other.getByRole("heading", { name: "Rack" })).toBeVisible();
  await expect(lost(other)).toHaveCount(0);
});

test("says where a container is, not where it is proposed to be, and goes up to there", async ({ page, seed, language }) => {
  await open(page, seed, `/${DISK}`, [node(randomUUID(), "Platter", 0, 0, DISK)]);
  await propose(page, language, [
    { do: "move_node", node: RACK, inside: PRINTER, x: 0, y: 0 },
    { do: "change_node", node: RACK, name: "Big rack" },
  ]);
  await closePanel(page);

  const path = page.getByRole("navigation", { name: "Breadcrumbs" });
  await expect(path.getByRole("link")).toHaveText(["Workshop", /Rack$/]);
  await expect(path).not.toContainText("Printer");
  await expect(path).not.toContainText("Big rack");
  await page.keyboard.press("u");
  await expect(page.getByRole("heading", { name: "Rack", exact: true })).toBeVisible();
  await expect(path.getByRole("link")).toHaveText([/Workshop$/]);
});

test("draws the connections there already are as they are, in a container that is only proposed", async ({ page, seed, language }) => {
  await open(page, seed);
  await propose(page, language, [
    { do: "add_node", as: "new:box", inside: null, name: "Box", x: 0, y: 240 },
    { do: "move_node", node: ROUTER, inside: "new:box", x: 0, y: 0 },
    { do: "move_node", node: PRINTER, inside: "new:box", x: 400, y: 0 },
  ]);
  await closePanel(page);
  await page.getByRole("button", { name: "Open Box, 2 inside" }).click();

  await expect(group(page, "Router, where it is proposed to move")).toBeVisible();
  await expect(page.getByLabel("Connection from Router to Printer: serves (network)", { exact: true })).toBeAttached();
  await expect(group(page, "Rack, outside Box")).toBeVisible();
  await expect(group(page, "Scanner, outside Box")).toBeVisible();
  await expect(page.locator(".strata-proposed-band")).toHaveCount(0);
  await expect(page.locator('[aria-label*="proposed to be added"], [aria-label*="proposed connection"]')).toHaveCount(0);
});

test("draws the connections of a copy moved into a layer, where both ends are in view", async ({ page, seed, language }) => {
  await open(page, seed, `/${RACK}`, [edge(randomUUID(), DISK!, ROUTER!, "reads from")]);
  await propose(page, language, [{ do: "move_node", node: PRINTER, inside: RACK, x: 0, y: 240 }]);
  await closePanel(page);
  await zoomToFit(page);

  await expect(group(page, "Printer, where it is proposed to move")).toBeVisible();
  await expect(page.getByLabel("Connection from Router to Printer: serves (network)", { exact: true })).toBeAttached();
  // The other end of this one is not in view here, and nothing is put there for it.
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await expect(page.locator(`.react-flow__node[data-id="${SCANNER}"]`)).toHaveCount(0);
  await expect(page.locator(".strata-proposed-band")).toHaveCount(0);
  await page.screenshot({ path: "/tmp/strata-proposal/moved-in-light.png" });
});

test("shows on a card that there would be something inside it, and opens it", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language, [{ do: "add_node", as: "new:tray", inside: PRINTER, name: "Paper tray", x: 0, y: 0 }]);
  await closePanel(page);
  await zoomToFit(page);

  await expect(group(page, "Printer, 1 proposed inside")).toBeVisible();
  const button = page.getByRole("button", { name: "Open Printer, 1 inside, proposed" });
  await expectAccessible(page, ["region"]);
  await page.screenshot({ path: "/tmp/strata-proposal/inside-light.png" });
  await button.click();
  await expect(page.getByRole("heading", { name: "Printer" })).toBeVisible();
  await expect(group(page, "Paper tray, proposed to be added")).toBeVisible();

  await page.keyboard.press("u");
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/models/${id}/${PRINTER}$`));
});

test("says of a stand-in that only moves where it is that it is to move", async ({ page, seed, language }) => {
  await open(page, seed, `/${RACK}`, [edge(randomUUID(), DISK!, ROUTER!, "reads from")]);
  await propose(page, language, [{ do: "move_node", node: ROUTER, x: 400, y: 80 }]);
  await closePanel(page);

  await expect(card(page, ROUTER!)).toHaveAttribute("aria-label", "Router, outside Rack, proposed to move");
});

/** Thirty-six cards in a grid, each connected to the one beside it, and a proposal that touches all over. */
function crowd() {
  const ids = Array.from({ length: 36 }, () => randomUUID());
  const at = (i: number) => ({ x: (i % 6) * 320, y: Math.floor(i / 6) * 176 });
  const operations: Operation[] = [
    ...ids.map((id, i) => node(id, `Machine ${i + 1}`, at(i).x, at(i).y, null, i % 3 === 0 ? "pump" : "")),
    ...ids.flatMap((id, i) => (i % 6 === 5 ? [] : [edge(randomUUID(), id, ids[i + 1]!, i % 2 === 0 ? "feeds" : "")])),
  ];
  const changes = [
    ...[0, 1, 2, 3].map((i) => ({ do: "add_node", as: `new:n${i}`, inside: null, name: `Spare ${i + 1}`, x: 160 + i * 480, y: 1104 })),
    ...[0, 1, 2, 3].map((i) => ({ do: "connect", from: ids[30 + i], to: `new:n${i}`, name: "backs up to" })),
    { do: "connect", from: ids[7], to: ids[14], name: "watches" },
    { do: "connect", from: ids[1], to: ids[0], name: "answers" },
    ...[8, 21].map((i) => ({ do: "remove_node", node: ids[i] })),
    ...[10, 27].map((i) => ({ do: "change_node", node: ids[i], type: "valve" })),
    { do: "move_node", node: ids[17], x: 1920, y: 880 },
  ];
  return { operations, changes };
}

for (const scheme of ["light", "dark"] as const) {
  test(`stays readable among many cards in the ${scheme} theme`, async ({ page, seed, language }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    const { operations, changes } = crowd();
    const { id } = await seed.model("Plant");
    await seed.change(id, operations);
    await page.goto(`/models/${id}`);
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(chatButton(page)).toBeVisible();
    await propose(page, language, changes);
    await closePanel(page);
    await zoomToFit(page);

    await expect(ghosts(page)).toHaveCount(5);
    await page.screenshot({ path: `/tmp/strata-proposal/dense-${scheme}.png` });
    await expectAccessible(page, ["region"]);
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`is told apart and accessible in the ${scheme} theme`, async ({ page, seed, language }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, seed);
    await propose(page, language);
    await closePanel(page);
    await zoomToFit(page);
    await expect(ghosts(page)).toHaveCount(2);
    await expect(group(page, BACKUP)).toBeVisible();

    await page.screenshot({ path: `/tmp/strata-proposal/sparse-${scheme}.png` });
    // The panel is an aside beside the page's main part, as before.
    await expectAccessible(page, ["region"]);
    await page.getByRole("button", { name: "Open Backup box, 3 inside" }).click();
    await expect(page.getByText("Proposed - accept it to edit")).toBeVisible();
    await zoomToFit(page);
    await page.screenshot({ path: `/tmp/strata-proposal/layer-${scheme}.png` });
    await page.getByRole("link", { name: "Workshop" }).click();
    await card(page, RACK!).getByRole("button", { name: "1 inside" }).click();
    await expect(group(page, "Main disk, proposed to move out of this layer")).toBeVisible();
    await page.screenshot({ path: `/tmp/strata-proposal/out-${scheme}.png` });
  });
}

test.describe("on a phone", () => {
  const { viewport, hasTouch, isMobile, userAgent, deviceScaleFactor } = devices["Pixel 7"];
  test.use({ viewport: { width: 390, height: viewport.height }, hasTouch, isMobile, userAgent, deviceScaleFactor });

  test("opens, at a tap, a card that there would be something inside", async ({ page, seed, language }) => {
    await open(page, seed);
    language.says(
      [{ call: "propose_changes", input: { changes: [{ do: "add_node", as: "new:tray", inside: ROUTER, name: "Tray", x: 0, y: 0 }] } }],
      [{ text: "Proposed." }],
    );
    await chatButton(page).tap();
    await ask(page, "Add a tray.");
    await expect(conversation(page)).toContainText("Proposed.");
    await panel(page).getByRole("button", { name: "Close" }).tap();
    // A layer opens close enough for the button to be hit.
    await page.reload();
    const button = page.getByRole("button", { name: "Open Router, 1 inside, proposed" });
    await expect(button).toBeInViewport();
    await page.screenshot({ path: "/tmp/strata-proposal/phone-inside-light.png" });
    await button.tap();
    await expect(group(page, "Tray, proposed to be added")).toBeVisible();
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`is drawn, and a proposed node is opened by a tap, in the ${scheme} theme`, async ({ page, seed, language }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, seed);
      language.says([{ call: "propose_changes", input: { changes: CHANGES } }], [{ text: "Proposed." }]);
      await chatButton(page).tap();
      await ask(page, "Set up a backup.");
      await expect(conversation(page)).toContainText("Proposed.");
      await panel(page).getByRole("button", { name: "Close" }).tap();
      await zoomToFit(page);
      await expect(ghosts(page)).toHaveCount(2);
      await expect(group(page, BACKUP)).toBeVisible();

      await page.screenshot({ path: `/tmp/strata-proposal/phone-${scheme}.png` });
      await expectAccessible(page, ["region"]);
      // Too far out to be read, the button is not there to be hit, as a card's is not. A layer opens closer.
      await page.reload();
      await expect(group(page, BACKUP)).toBeAttached();
      // It opens on the middle of the layer, and a swipe brings the left of it into view.
      const touch = await finger(page);
      const [from, to] = [{ x: 40, y: 700 }, { x: 340, y: 700 }];
      await touch.down(from);
      await touch.move(from, to);
      await touch.up();
      await expect(page.getByRole("button", { name: "Open Backup box, 3 inside" })).toBeInViewport();
      await page.screenshot({ path: `/tmp/strata-proposal/phone-near-${scheme}.png` });
      await page.getByRole("button", { name: "Open Backup box, 3 inside" }).tap();
      await expect(page.getByText("Proposed - accept it to edit")).toBeVisible();
      await expect(group(page, "Cold disk, proposed to be added")).toBeVisible();
      await page.screenshot({ path: `/tmp/strata-proposal/phone-layer-${scheme}.png` });
    });
  }
});
