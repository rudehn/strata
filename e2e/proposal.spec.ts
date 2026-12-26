// The card of a proposal in the chat: what it says, and accepting and discarding it, with a scripted language model.
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import { atRest, expect, expectAccessible, test } from "./fixtures.ts";
import { gate } from "./language.ts";
import type { Language, Piece } from "./language.ts";
import { ask, chatButton, card, conversation, DISK, field, open, panel, RACK, ROUTER, short } from "./chatting.ts";

// The panel is an aside beside the page's main part, as before.
const RULES = ["region"];

const BACKUP = [
  { do: "add_node", as: "new:backup", inside: short(RACK), name: "Backup disk", type: "disk", x: 0, y: 160 },
  { do: "connect", from: short(DISK), to: "new:backup", name: "backs up to" },
];
/** A node of its own with two inside it, so that there is a layer that only the proposal has. */
const BOX = [
  { do: "add_node", as: "new:box", inside: null, name: "Backup box", x: 0, y: 240 },
  { do: "add_node", as: "new:cold", inside: "new:box", name: "Cold disk", x: 0, y: 0 },
  { do: "add_node", as: "new:tape", inside: "new:box", name: "Tape drive", x: 400, y: 0 },
];

const proposalCard = (page: Page) => panel(page).getByRole("region", { name: "Proposal" });
const button = (page: Page, name: string | RegExp) => proposalCard(page).getByRole("button", { name, exact: true });
const ghosts = (page: Page) => page.locator(".react-flow__node-ghost");
const calls = (changes: unknown[]): Piece => ({ call: "propose_changes", input: { changes } });
/** The last message that the language model was last sent. */
const told = (language: Language) => JSON.stringify(language.requests.at(-1)!.body.messages.at(-1));

async function propose(page: Page, language: Language, changes: unknown[] = BACKUP, answer = "Proposed."): Promise<void> {
  language.says([calls(changes)], [{ text: answer }]);
  if (await field(page).isVisible()) await field(page).focus();
  else await page.keyboard.press("a");
  await expect(field(page)).toBeFocused();
  await ask(page, "Add a backup disk.");
  await expect(conversation(page)).toContainText(answer);
  await expect(proposalCard(page)).toBeVisible();
}

/** Sends another message, and gives what the language model was told with it. */
async function toldNext(page: Page, language: Language, text = "And now?"): Promise<string> {
  language.says([{ text: `Heard: ${text}` }]);
  await ask(page, text);
  await expect(conversation(page)).toContainText(`Heard: ${text}`);
  return told(language);
}

/** A picture of what is on screen, once nothing is still fading or sliding in. */
async function picture(page: Page, name: string): Promise<void> {
  await atRest(page);
  await page.screenshot({ path: `/tmp/strata-accept/${name}.png` });
}

/** What the browser asked the server to change, in order. */
function changesSent(page: Page): { author?: string; summary: string }[] {
  const sent: { author?: string; summary: string }[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/changes")) {
      sent.push(request.postDataJSON() as { author?: string; summary: string });
    }
  });
  return sent;
}

test("sums up what is proposed, accepts it as one change, and one undo takes it all back", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  const sent = changesSent(page);
  await propose(page, language);

  await expect(proposalCard(page)).toContainText("In Rack: 1 node and 1 connection added");
  expect((await seed.read(id)).nodes).toHaveLength(3);
  expect(sent).toEqual([]);

  await button(page, "Accept").click();

  await expect(proposalCard(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(conversation(page)).toContainText("Accepted");
  // And said to a screen reader.
  await expect(panel(page).getByRole("log")).toContainText("Accepted");
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
  expect((await seed.read(id)).edges).toHaveLength(2);
  expect(sent.map(({ author }) => author)).toEqual(["Assistant"]);
  await expect(ghosts(page)).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(page.locator("[data-canvas]")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(3);
  expect((await seed.read(id)).edges).toHaveLength(1);
  expect(sent.map(({ author }) => author ?? "You")).toEqual(["Assistant", "You"]);
  await page.keyboard.press("a");
  await expect(conversation(page)).toContainText("Undone");

  const next = await toldNext(page, language);
  expect(next).toContain("accepted your proposal");
  expect(next).toContain("undid the accepted proposal");
});

test("is added to by a later message, and accepted as it then is", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  const made = JSON.stringify(language.requests[1]!.body.messages);
  const backup = /new:backup is node ([0-9a-f]{8})/.exec(made)![1]!;

  language.says(
    [calls([{ do: "change_node", node: backup, name: "Vault" }, { do: "change_node", node: short(ROUTER), name: "Gateway" }])],
    [{ text: "Renamed." }],
  );
  await ask(page, "Call it Vault instead.");
  await expect(conversation(page)).toContainText("Renamed.");
  await expect(proposalCard(page)).toContainText("At the top: 1 node changed");
  await expect(proposalCard(page)).toContainText("Router: name becomes “Gateway”");
  await expect(proposalCard(page)).toContainText("In Rack: 1 node and 1 connection added");

  await button(page, "Accept").click();

  await expect.poll(async () => (await seed.read(id)).nodes.map(({ name }) => name).sort()).toEqual([
    "Gateway",
    "Main disk",
    "Rack",
    "Vault",
  ]);
});

test("is gone once discarded, with nothing made", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language, BOX);
  const before = await seed.read(id);

  await button(page, "Discard").click();

  await expect(proposalCard(page)).toHaveCount(0);
  await expect(ghosts(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(conversation(page)).toContainText("Discarded");
  expect(await seed.read(id)).toEqual(before);
  expect(await toldNext(page, language)).toContain("discarded your proposal");
});

test("says what has changed by hand since, and accepts it anyway when told to", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language, [{ do: "change_node", node: short(ROUTER), name: "Gateway" }]);

  await card(page, ROUTER).click();
  await panel(page).getByRole("tab", { name: "Details" }).click();
  await panel(page).getByRole("textbox", { name: "Name" }).fill("Modem");
  await panel(page).getByRole("textbox", { name: "Name" }).press("Enter");
  await panel(page).getByRole("tab", { name: "Chat" }).click();

  await expect(proposalCard(page)).toContainText("Changed in the model since this was proposed:");
  await expect(button(page, "Modem: name")).toBeVisible();
  await expect(button(page, "Accept")).toHaveCount(0);
  await button(page, "Accept anyway").click();

  await expect.poll(async () => (await seed.read(id)).nodes.find((each) => each.id === ROUTER)!.name).toBe("Gateway");
  await expect(proposalCard(page)).toHaveCount(0);
});

test("refuses what has changed elsewhere meanwhile, says so, and can ask again", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language, [{ do: "change_node", node: short(ROUTER), name: "Gateway" }]);
  await seed.change(id, [{ op: "updateNode", id: ROUTER, set: { name: "Modem" } }]);

  await button(page, "Accept").click();

  await expect(panel(page)).toContainText("The proposal was not accepted, because the model had changed what it sets.");
  await expect(button(page, "Modem: name")).toBeVisible();
  // The button that was pressed has gone, and the keyboard is still with the card.
  await expect(proposalCard(page)).toBeFocused();
  expect((await seed.read(id)).nodes.find((each) => each.id === ROUTER)!.name).toBe("Modem");

  const wait = gate();
  language.says([{ wait: wait.wait }, calls([{ do: "change_node", node: short(ROUTER), name: "Gateway" }])], [{ text: "Again." }]);
  await field(page).fill("Half a thought");
  await button(page, "Ask again").click();

  await expect(conversation(page)).toContainText("Propose that again, for the model as it is now.");
  await expect(proposalCard(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("Half a thought");
  wait.open();
  await expect(conversation(page)).toContainText("Again.");
  await expect(button(page, "Accept")).toBeVisible();
  await expect(proposalCard(page)).not.toContainText("Changed in the model");
});

test("says why it no longer fits once what it is about is deleted, until that is undone", async ({ page, seed, language }) => {
  await open(page, seed);
  await propose(page, language, [...BACKUP, { do: "change_node", node: short(ROUTER), name: "Gateway" }]);

  await card(page, ROUTER).click();
  await page.keyboard.press("Delete");
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();
  await expect(proposalCard(page)).toContainText("It no longer fits the model, so it is not drawn. Something it changes has been deleted.");
  await expect(ghosts(page)).toHaveCount(0);
  await expect(button(page, "Accept")).toHaveCount(0);
  await expect(button(page, "Ask again")).toBeVisible();
  await expect(button(page, "Discard")).toBeVisible();

  await page.keyboard.press("ControlOrMeta+z");

  await expect(button(page, "Accept")).toBeVisible();
  await expect(proposalCard(page)).not.toContainText("no longer fits");
});

test("says why it no longer fits once the container it adds to is deleted", async ({ page, seed, language }) => {
  await open(page, seed);
  await propose(page, language);

  await card(page, RACK).click();
  await page.keyboard.press("Delete");
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();

  await expect(proposalCard(page)).toContainText("A node it adds to has been deleted.");
});

test("says that it was not made when the server refuses it, and keeps it", async ({ page, seed, language, problems }) => {
  await open(page, seed);
  await propose(page, language);
  problems.allow(/Failed to load resource/);
  const error = { code: "not-found", message: "Something this was about has been deleted." };
  await page.route("**/changes", (route) => route.fulfill({ status: 422, json: { error } }));

  await button(page, "Accept").click();

  await expect(conversation(page)).toContainText("Not made: Something this was about has been deleted.");
  await expect(button(page, "Accept")).toBeVisible();
  await expect(field(page)).toBeFocused();
});

test("changes nothing while the server cannot be reached", async ({ page, seed, language, context, problems }) => {
  const id = await open(page, seed);
  await propose(page, language);
  problems.allow(/Failed to load resource|ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(true);

  await button(page, "Accept").click();

  await expect(panel(page)).toContainText("The proposal was not accepted, because the server could not be reached.");
  await expect(button(page, "Accept")).toBeFocused();
  await context.setOffline(false);
  expect((await seed.read(id)).nodes).toHaveLength(3);
  await button(page, "Accept").click();
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
});

test("is accepted once when two tabs have it", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(card(other, ROUTER)).toBeVisible();
  await other.keyboard.press("a");
  await expect(button(other, "Accept")).toBeVisible();
  await button(other, "Discard").focus();

  await button(page, "Accept").click();

  await expect(proposalCard(other)).toHaveCount(0);
  await expect(field(other)).toBeFocused();
  await expect(conversation(other)).toContainText("Accepted");
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
  expect((await seed.read(id)).edges).toHaveLength(2);
});

test("can be finished after a reload in the middle of accepting it", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);
  // Saved by the server, which the page never hears of.
  await page.route("**/changes", async (route) => void (await route.fetch()));
  page.on("dialog", (dialog) => void dialog.accept());
  await button(page, "Accept").click();
  await expect(panel(page)).toContainText("Saving what you accepted...");
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);

  // Held to the end: let go while the page is there, the answer may reach it, and then nothing is left unfinished.
  await page.reload();
  await page.unroute("**/changes");
  await chatButton(page).click();

  await expect(proposalCard(page)).toContainText("The model already has all of this, so there is nothing left to do.");
  await expect(button(page, "Discard")).toHaveCount(0);
  await button(page, "Mark as accepted").click();

  await expect(proposalCard(page)).toHaveCount(0);
  await expect(conversation(page)).toContainText("Accepted");
  expect((await seed.read(id)).nodes).toHaveLength(4);
  expect(await toldNext(page, language)).toContain("accepted your proposal");
});

test("waits while an answer runs, and is marked unfinished when that is stopped", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  const wait = gate();
  language.says([calls(BACKUP)], [{ text: "Working" }, { wait: wait.wait }]);
  await page.keyboard.press("a");
  await ask(page, "Add a backup disk.");

  await expect(proposalCard(page)).toBeVisible();
  await expect(button(page, "Accept")).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, "Discard")).toHaveAttribute("aria-disabled", "true");
  await expect(proposalCard(page)).toContainText("You can accept or discard once the answer has finished.");
  await button(page, "Accept").click({ force: true });
  expect((await seed.read(id)).nodes).toHaveLength(3);

  await panel(page).getByRole("button", { name: "Stop" }).click();

  await expect(proposalCard(page)).toContainText("Unfinished");
  await button(page, "Accept").click();
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
});

test("says what is proposed when only the model's name would change", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language, [{ do: "change_model", name: "Studio" }]);

  await expect(proposalCard(page)).toContainText("The model: name becomes “Studio”");
  await expect(button(page, "Show")).toHaveCount(0);
  await button(page, "Accept").click();
  await expect.poll(async () => (await seed.read(id)).name).toBe("Studio");
});

test("opens a layer by its line, and goes to the proposal by Show", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);

  await button(page, "In Rack: 1 node and 1 connection added").click();

  await expect(page).toHaveURL(new RegExp(`/models/${id}/${RACK}$`));
  await expect(page.getByRole("group", { name: "Backup disk, disk, proposed to be added" })).toBeInViewport();
  // As after a link in an answer, the keyboard is with the layer that was opened.
  await expect(page.locator("[data-canvas]")).toBeFocused();
  await button(page, "Show").click();
  await expect(page).toHaveURL(new RegExp(`/models/${id}/${RACK}$`));
});

test("asks before starting anew would drop it, and not otherwise", async ({ page, seed, language }) => {
  await open(page, seed);
  await propose(page, language);
  const anew = panel(page).getByRole("button", { name: "New conversation" });
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));

  await anew.click();
  await expect(dialog).toContainText("The open proposal goes with this one.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(proposalCard(page)).toBeVisible();
  await expect(anew).toBeFocused();

  await anew.click();
  await dialog.getByRole("button", { name: "Start anew" }).click();
  await expect(proposalCard(page)).toHaveCount(0);
  await expect(conversation(page)).not.toContainText("Proposed.");
  await expect(field(page)).toBeFocused();

  language.says([{ text: "Hello." }]);
  await ask(page, "Hi.");
  await expect(conversation(page)).toContainText("Hello.");
  await anew.click();
  await expect(dialog).toHaveCount(0);
  await expect(conversation(page)).not.toContainText("Hello.");
});

/** Opens the layer that only the proposal has, by its line on the card. */
async function intoTheBox(page: Page, seed: Parameters<typeof open>[1], language: Language): Promise<string> {
  const id = await open(page, seed);
  await propose(page, language, BOX);
  await button(page, "In Backup box: 2 nodes added").click();
  await expect(page.getByRole("heading", { name: "Backup box" })).toBeVisible();
  await expect(page.getByText("Proposed - accept it to edit")).toBeVisible();
  return id;
}

test("stays in a layer that only the proposal had once it is accepted, now to be edited", async ({ page, seed, language }) => {
  const id = await intoTheBox(page, seed, language);
  const address = page.url();

  await button(page, "Accept").click();

  await expect(page.getByText("Proposed - accept it to edit")).toHaveCount(0);
  await expect(page.locator(".react-flow__node-card")).toHaveCount(2);
  expect(page.url()).toBe(address);
  await expect(page.getByRole("button", { name: "Add node" })).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText("is no longer there")).toHaveCount(0);
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(6);
});

test("leaves a layer that only the proposal had once it is discarded, and says so", async ({ page, seed, language }) => {
  const id = await intoTheBox(page, seed, language);

  await button(page, "Discard").click();

  await expect(page).toHaveURL(new RegExp(`/models/${id}$`));
  await expect(page.getByText("“Backup box” is no longer there")).toBeVisible();
  await expect(ghosts(page)).toHaveCount(0);
});

test("is accepted by the keyboard alone", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  await propose(page, language);

  // Backwards from the field: the conversation's buttons come before the card, and the card just before the field.
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Discard")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Accept")).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(field(page)).toBeFocused();
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
  // Nothing more was done to the model by the keys that followed.
  await page.keyboard.press("Delete");
  expect((await seed.read(id)).nodes).toHaveLength(4);
});

/**
 * Goes through every state the card and its lines can be in, checking each for accessibility and taking its picture.
 * @param prefix Of the pictures' names, one for each width.
 */
function walksTheStates(scheme: "light" | "dark", prefix: string): void {
  test(`shows each state accessibly in the ${scheme} theme`, async ({ page, seed, language, context, problems }) => {
  // Many states, each checked and pictured: half the usual time alone, and more than all of it on a busy machine.
  test.slow();
  problems.allow(/Failed to load resource|ERR_INTERNET_DISCONNECTED/);
  await page.emulateMedia({ colorScheme: scheme });
  const id = await open(page, seed);
  const shot = async (name: string, shown: string | RegExp) => {
    await panel(page).getByText(shown).first().scrollIntoViewIfNeeded();
    await expect(panel(page).getByText(shown).first()).toBeInViewport();
    await picture(page, `${prefix}${name}-${scheme}`);
    await expectAccessible(page, RULES);
  };

  const wait = gate();
  language.says([calls(BACKUP)], [{ text: "I put a backup disk in Rack, next to Main disk." }, { wait: wait.wait }]);
  await page.keyboard.press("a");
  await ask(page, "Add a backup disk.");
  await expect(proposalCard(page)).toBeVisible();
  await shot("waits", "You can accept or discard once the answer has finished.");
  wait.open();
  await expect(button(page, "Accept")).not.toHaveAttribute("aria-disabled", "true");
  await shot("open", "In Rack: 1 node and 1 connection added");

  await context.setOffline(true);
  await button(page, "Accept").click();
  await shot("unreachable", /server could not be reached/);
  await context.setOffline(false);
  await button(page, "Accept").click();
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
  await shot("accepted", "Accepted");
  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await shot("undone", "Undone");

  await propose(page, language, [{ do: "change_node", node: short(ROUTER), name: "Gateway" }, ...BOX], "Renamed, with a box.");
  await seed.change(id, [{ op: "updateNode", id: ROUTER, set: { name: "Modem" } }]);
  await button(page, "Accept").click();
  await shot("changed", "Changed in the model since this was proposed:");
  for (const name of ["Accept anyway", "Ask again", "Discard"]) {
    await expect(button(page, name)).toBeInViewport({ ratio: 0.99 });
  }

  await seed.change(id, [{ op: "removeNode", id: ROUTER }]);
  await button(page, "Accept anyway").click();
  await shot("broken", /It no longer fits the model/);

  await panel(page).getByRole("button", { name: "New conversation" }).click();
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await expect(dialog.getByRole("button", { name: "Start anew" })).toBeVisible();
  // Visible, as tests count it, from the start of its fade.
  await expect(dialog).toHaveCSS("opacity", "1");
  await picture(page, `${prefix}ask-anew-${scheme}`);
  await expectAccessible(page, RULES);
  await dialog.getByRole("button", { name: "Start anew" }).click();

  language.says([calls(BACKUP)], [{ status: 400, body: { error: { message: "No." } } }]);
  await ask(page, "Add a backup disk.");
  await shot("unfinished", "Unfinished");
  await button(page, "Discard").click();
  await shot("discarded", "Discarded");

  const deep = ["a", "b", "c", "d", "e", "f", "g"].map((name, at, all) => ({
    do: "add_node",
    as: `new:${name}`,
    inside: at === 0 ? null : `new:${all[at - 1]}`,
    name: `Shelf ${at + 1} of the archive`,
  }));
  await propose(page, language, [...deep, { do: "remove_node", node: short(RACK) }, { do: "change_model", name: "Studio" }], "Shelves.");
  await shot("many", "and 3 more");
  // However long the proposal, what is under the card stays on screen.
  await expect(panel(page).getByRole("button", { name: "New conversation" })).toBeInViewport({ ratio: 0.99 });
  await expect(button(page, "Accept")).toBeInViewport({ ratio: 0.99 });
  await button(page, "and 3 more").click();
  await button(page, "Show fewer").scrollIntoViewIfNeeded();
  await shot("many-whole", "Show fewer");
  await button(page, "Discard").click();

  await propose(page, language, BACKUP, "Once more.");
  const error = { code: "not-found", message: "Something this was about has been deleted." };
  await page.route("**/changes", (route) => route.fulfill({ status: 422, json: { error } }));
  await button(page, "Accept").click();
  await shot("not-made", /^Not made: Something/);

  // Saved by the server, which the page never hears of.
  await page.unroute("**/changes");
  await page.route("**/changes", async (route) => void (await route.fetch()));
  page.on("dialog", (dialog) => void dialog.accept());
  const before = (await seed.read(id)).nodes.length;
  await button(page, "Accept").click();
  await shot("saving", "Saving what you accepted...");
  await expect.poll(async () => (await seed.read(id)).nodes.length).toBeGreaterThan(before);
  // As above: held until the page is gone.
  await page.reload();
  await page.unroute("**/changes");
  await chatButton(page).click();
  await shot("made", /already has all of this/);
  // The question before a new conversation does not say that nothing of it is in the model.
  await panel(page).getByRole("button", { name: "New conversation" }).click();
  await expect(dialog).toContainText("The model already has all of it.");
  await expect(dialog).not.toContainText("Nothing of it");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  });
}

test.describe("on a wide screen", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const scheme of ["light", "dark"] as const) walksTheStates(scheme, "");
});

test.describe("on a phone", () => {
  const { viewport, hasTouch, isMobile, userAgent, deviceScaleFactor } = devices["Pixel 7"];
  test.use({ viewport: { width: 390, height: viewport.height }, hasTouch, isMobile, userAgent, deviceScaleFactor });

  for (const scheme of ["light", "dark"] as const) walksTheStates(scheme, "phone-");

  for (const scheme of ["light", "dark"] as const) {
    test(`is read, shown and accepted by touch in the ${scheme} theme`, async ({ page, seed, language }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const id = await open(page, seed);
      language.says([calls(BACKUP)], [{ text: "I put a backup disk in Rack." }]);
      await chatButton(page).tap();
      await ask(page, "Add a backup disk.");
      await expect(button(page, "Accept")).toBeVisible();
      await expect(conversation(page)).toContainText("I put a backup disk in Rack.");
      for (const name of ["Show", "Accept", "Discard", "In Rack: 1 node and 1 connection added"]) {
        expect((await button(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(32);
      }
      await picture(page, `phone-open-${scheme}`);
      await expectAccessible(page, RULES);

      await button(page, "Show").tap();
      await expect(page.getByRole("group", { name: "Backup disk, disk, proposed to be added" })).toBeInViewport();
      await picture(page, `phone-shown-${scheme}`);
      await expect(field(page)).not.toBeFocused();

      await button(page, "Accept").tap();
      await expect(conversation(page)).toBeFocused();
      await expect(conversation(page)).toContainText("Accepted");
      await expect.poll(async () => (await seed.read(id)).nodes.length).toBe(4);
      await picture(page, `phone-accepted-${scheme}`);
      await expectAccessible(page, RULES);
    });
  }
});

test.describe("on a phone of 390 by 844", () => {
  const { userAgent, deviceScaleFactor } = devices["Pixel 7"];
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent, deviceScaleFactor });

  test("shows what accepting anyway would do before it is pressed", async ({ page, seed, language }) => {
    const id = await open(page, seed);
    await chatButton(page).tap();
    // Much has changed, so that the list of it alone is longer than the card has room for.
    const added = Array.from({ length: 6 }, (_, at) => ({ do: "add_node", as: `new:${at}`, inside: null, name: `Spare ${at}` }));
    await propose(page, language, [
      { do: "change_node", node: short(ROUTER), name: "Gateway", description: "At the door." },
      { do: "remove_node", node: short(RACK) },
      ...added,
    ]);
    await seed.change(id, [
      { op: "updateNode", id: ROUTER, set: { name: "Modem" } },
      { op: "updateNode", id: DISK, set: { name: "Old disk" } },
    ]);
    await button(page, "Accept").tap();
    await expect(button(page, "Accept anyway")).toBeVisible();

    for (const seen of [
      proposalCard(page).getByText("Changed in the model since this was proposed:"),
      proposalCard(page).getByText("Accepting it anyway would do this:"),
      button(page, /^At the top:/),
      proposalCard(page).getByText(/would be removed in all/),
      button(page, "Accept anyway"),
    ]) {
      await expect(seen).toBeInViewport({ ratio: 0.99 });
    }
    await picture(page, "phone-anyway-light");
    // The card says it, so it is not said again under it, where there is no room to.
    const again = panel(page).locator("p", { hasText: "The proposal was not accepted, because the model had changed" });
    expect((await again.first().locator("..").boundingBox())!.height).toBeLessThanOrEqual(1);
    await expect(panel(page).getByRole("button", { name: "New conversation" })).toBeInViewport({ ratio: 0.99 });
    await picture(page, "phone-anyway-light");
    await expectAccessible(page, RULES);
  });
});

test("says on the chat's button that a proposal is waiting, with the chat closed", async ({ page, seed, language }) => {
  await open(page, seed);
  await expect(chatButton(page)).toHaveAccessibleName("Chat");
  await propose(page, language);
  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(chatButton(page)).toHaveAccessibleName("Chat, a proposal is waiting");
  // A mark that is seen, and not a change of color.
  await expect(chatButton(page).locator("[data-waiting]")).toBeVisible();
  await picture(page, "waiting-mark-light");
  await expectAccessible(page, RULES);

  await page.reload();
  await expect(chatButton(page)).toHaveAccessibleName("Chat, a proposal is waiting");
  await chatButton(page).click();
  await button(page, "Discard").click();
  await expect(chatButton(page)).toHaveAccessibleName("Chat");
  await expect(chatButton(page).locator("[data-waiting]")).toHaveCount(0);
});

