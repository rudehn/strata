// The chat in the editor, with a scripted language model: asking, following the work and reading the answer.
import type { Page } from "@playwright/test";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { gate } from "./language.ts";
import type { Piece } from "./language.ts";
import { ask, card, chatButton, conversation, DISK, field, open, panel, RACK, ROUTER, short } from "./chatting.ts";

// The panel is an aside beside the page's main part, as before.
const RULES = ["region"];

const search = { call: "search", input: { text: "disk" } };

test("opens by its button and by the key A, with the field in focus", async ({ page, seed }) => {
  await open(page, seed);
  await expect(panel(page)).toHaveCount(0);

  await chatButton(page).click();
  await expect(field(page)).toBeFocused();
  await expect(panel(page).getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");

  await panel(page).getByRole("button", { name: "Close" }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("a");
  await expect(field(page)).toBeFocused();
  // The key opened it, and did not end up in the field.
  await expect(field(page)).toHaveValue("");

  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toContainText("Open the chat and ask");
});

test("keeps showing while things are selected, and says what a message is about", async ({ page, seed, language }) => {
  await open(page, seed);
  await page.keyboard.press("a");
  await card(page, ROUTER).click();

  await expect(field(page)).toBeVisible();
  await expect(panel(page)).toContainText("About: Router");
  await panel(page).getByRole("tab", { name: "Details" }).click();
  await expect(panel(page).getByRole("heading", { name: "Node" })).toBeVisible();
  await panel(page).getByRole("tab", { name: "Chat" }).click();

  language.says([{ text: "Noted." }], [{ text: "Noted again." }]);
  await ask(page, "What is this?");
  await expect(conversation(page)).toContainText("Noted.");
  expect(JSON.stringify(language.requests[0]!.body.messages)).toContain(`Selected: node ${ROUTER}`);

  await panel(page).getByRole("button", { name: "Leave the selection out" }).click();
  await expect(panel(page)).not.toContainText("About:");
  await ask(page, "And now?");
  await expect(conversation(page)).toContainText("Noted again.");
  expect(JSON.stringify(language.requests[1]!.body.messages.at(-1))).toContain("Nothing is selected.");
});

test("says once what goes to whom", async ({ page, seed, stack }) => {
  const id = await open(page, seed);
  await page.keyboard.press("a");

  await expect(conversation(page)).toContainText(`goes to ${stack.sentTo}`);
  // This server has no key, and so none is spent.
  await expect(conversation(page)).not.toContainText("key's credit");
  await expect(conversation(page)).toContainText("It shows you what it would do, and nothing changes until you accept.");

  await page.goto(`/models/${id}`);
  await chatButton(page).click();
  await expect(field(page)).toBeVisible();
  await expect(conversation(page)).not.toContainText(`goes to ${stack.sentTo}`);
});

test("says why a message was not sent, and keeps it", async ({ page, seed, problems }) => {
  await open(page, seed);
  problems.allow(/Failed to load resource/);
  await page.route("**/changes", (route) => route.abort("internetdisconnected"));
  await card(page, ROUTER).click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("a");

  await ask(page, "Hello?");

  await expect(panel(page)).toContainText("Your message was not sent, because your edits could not be saved yet.");
  await expect(field(page)).toHaveValue("Hello?");
  await page.unroute("**/changes");
});

test("shows the work while it goes on, folds it when done, and says what it cost", async ({ page, seed, language }) => {
  await open(page, seed);
  const [first, second] = [gate(), gate()];
  language.says(
    [{ thinking: "I need to find the disks." }, { wait: first.wait }, search],
    [{ wait: second.wait }, { text: `The [Main disk](node:${short(DISK)}) is in the [Rack](node:${RACK}).` }],
  );
  await page.keyboard.press("a");
  await ask(page, "Where are the disks?");

  const work = conversation(page).getByRole("button", { name: /^Working, \d+ s$/ });
  await expect(work).toHaveAttribute("aria-expanded", "true");
  await expect(conversation(page)).toContainText("I need to find the disks.");
  await expectAccessible(page, RULES);
  await expect(panel(page).getByRole("button", { name: "New conversation" })).toHaveCount(0);
  first.open();
  await expect(conversation(page).getByRole("button", { name: 'Searched for "disk": 1 found' })).toBeVisible();
  await expect(conversation(page)).toContainText("Thinking...");
  second.open();

  const done = conversation(page).getByRole("button", { name: /^Worked for \d+ s, 1 step$/ });
  await expect(done).toHaveAttribute("aria-expanded", "false");
  await expect(conversation(page)).not.toContainText("I need to find the disks.");
  await expect(conversation(page)).toContainText("Tokens used: 40 in, 8 out");
  await expect(panel(page).getByRole("log")).toContainText('Searched for "disk": 1 found');
  await expect(panel(page).getByRole("log")).toContainText("The Main disk is in the Rack.");
  await expect(panel(page).getByRole("log")).not.toContainText("I need to find");
  await expectAccessible(page, RULES);

  await done.click();
  await conversation(page).getByRole("button", { name: 'Searched for "disk": 1 found' }).click();
  await expect(conversation(page)).toContainText('"text": "disk"');
  await expectAccessible(page, RULES);
});

test("leaves a section as it was put by hand", async ({ page, seed, language }) => {
  await open(page, seed);
  const held = gate();
  language.says([{ thinking: "Hm." }, { wait: held.wait }, { text: "Done." }]);
  await page.keyboard.press("a");
  await ask(page, "Hello?");
  const work = conversation(page).getByRole("button", { name: /^Working/ });
  await work.click();
  await work.click();
  held.open();

  await expect(conversation(page).getByRole("button", { name: /^Worked for/ })).toHaveAttribute("aria-expanded", "true");
});

test("goes to what a link names, also in another layer", async ({ page, seed, language }) => {
  const id = await open(page, seed);
  language.says([{ text: `It is the [Main disk](node:${short(DISK)}), not [the old one](node:ffffffff).` }]);
  await page.keyboard.press("a");
  await ask(page, "Which disk?");
  await expect(conversation(page).getByRole("button", { name: "the old one" })).toHaveCount(0);

  await conversation(page).getByRole("button", { name: "Main disk" }).click();

  await expect(page).toHaveURL(`/models/${id}/${RACK}`);
  await expect(card(page, DISK)).toHaveClass(/selected/);
  await expect(card(page, DISK)).toBeInViewport();
  await expect(field(page)).toBeVisible();
});

test("stops at once, keeps what has arrived, and tries again", async ({ page, seed, language }) => {
  await open(page, seed);
  const held = gate();
  language.says([{ text: "The first half. " }, { wait: held.wait }], [{ text: "All of it." }]);
  await page.keyboard.press("a");
  await ask(page, "Tell me.");
  await expect(conversation(page)).toContainText("The first half.");

  await panel(page).getByRole("button", { name: "Stop" }).click();

  await expect(conversation(page)).toContainText("Stopped.");
  await expect(conversation(page)).toContainText("The first half.");
  await conversation(page).getByRole("button", { name: "Try again" }).click();
  await expect(conversation(page)).toContainText("All of it.");
  await expect(conversation(page)).not.toContainText("Stopped.");
});

const refused = (status: number, code: string): Piece[] => [{ status, body: { error: { message: "No.", type: code, code } } }];

const FAILURES: [string, Piece[][], string][] = [
  ["a wrong key", [refused(401, "invalid_api_key")], "The language model did not accept the server's key."],
  ["no credit", [refused(402, "insufficient_quota")], "The key is out of credit or has reached its spending limit."],
  ["a busy provider", [refused(429, "rate_limit"), refused(429, "rate_limit")], "The language model is too busy just now."],
  ["a provider not reached", [refused(502, "bad_gateway"), refused(502, "bad_gateway")], "The language model could not be reached."],
  ["a refusal", [refused(400, "content_filter")], "The language model would not answer this."],
  ["another failure", [refused(400, "nonsense")], "The answer failed."],
  [
    "an unknown language model",
    [refused(404, "model_not_found")],
    "The answer failed. Check the server's AGENT_MODEL, and AGENT_BASE_URL if it is set.",
  ],
];

for (const [what, turns, said] of FAILURES) {
  test(`says of ${what} what it is, and offers to try again`, async ({ page, seed, language }) => {
    await open(page, seed);
    language.says(...turns, [{ text: "There you are." }]);
    await page.keyboard.press("a");
    await ask(page, "Hello?");

    await expect(conversation(page)).toContainText(said);
    await expect(conversation(page)).toContainText("Hello?");
    await conversation(page).getByRole("button", { name: "Try again" }).click();

    await expect(conversation(page)).toContainText("There you are.");
  });
}

test("offers a new conversation when this one is too long", async ({ page, seed, language }) => {
  await open(page, seed);
  language.says(refused(400, "context_length_exceeded"));
  await page.keyboard.press("a");
  await ask(page, "Hello?");
  await expect(conversation(page)).toContainText("This conversation is too long for the language model.");
  await expect(conversation(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "New conversation" })).toHaveCount(1);
  await expectAccessible(page, RULES);

  await conversation(page).getByRole("button", { name: "New conversation" }).click();

  await expect(conversation(page)).not.toContainText("Hello?");
  await expect(field(page)).toBeFocused();
});

test("stops after 25 rounds and goes on when asked", async ({ page, seed, language }) => {
  await open(page, seed);
  language.says(...Array.from({ length: 25 }, () => [{ call: "describe_model", input: {} }]), [{ text: "Finished." }]);
  await page.keyboard.press("a");
  await ask(page, "Look at everything.");

  await expect(conversation(page)).toContainText("The assistant reached the limit of 25 rounds of steps.");
  await conversation(page).getByRole("button", { name: "Go on" }).click();

  await expect(conversation(page)).toContainText("Finished.");
});

test("is there again after a reload, with an answer that the reload cut off marked so", async ({ page, seed, language }) => {
  await open(page, seed);
  const held = gate();
  language.says([{ text: "First answer." }], [{ text: "Half an " }, { wait: held.wait }]);
  await page.keyboard.press("a");
  await ask(page, "One?");
  await expect(conversation(page)).toContainText("First answer.");
  await ask(page, "Two?");
  await expect(conversation(page)).toContainText("Half an");
  await page.waitForTimeout(700);

  await page.reload();
  await chatButton(page).click();

  await expect(conversation(page)).toContainText("First answer.");
  await expect(conversation(page)).toContainText("Half an");
  await expect(conversation(page)).toContainText("The answer broke off.");
  await expect(conversation(page).getByRole("button", { name: "Try again" })).toBeVisible();

  await panel(page).getByRole("button", { name: "New conversation" }).click();
  await expect(conversation(page)).not.toContainText("First answer.");
  await expect(conversation(page)).toContainText("Ask about this model");
});

test("follows new text, unless it was scrolled up", async ({ page, seed, language }) => {
  await open(page, seed);
  const held = gate();
  const lines = (from: number) => Array.from({ length: 30 }, (_, i) => `Line ${from + i}.`).join("\n\n");
  language.says([{ text: `${lines(1)}\n\n` }, { wait: held.wait }, { text: lines(31) }]);
  await page.keyboard.press("a");
  await ask(page, "Count.");
  await expect(conversation(page).getByText("Line 30.")).toBeInViewport();
  await expect(panel(page).getByRole("button", { name: "Newest" })).toHaveCount(0);

  await conversation(page).evaluate((element) => element.scrollTo(0, 0));
  await expect(panel(page).getByRole("button", { name: "Newest" })).toBeVisible();
  held.open();
  await expect(conversation(page).getByText("Line 60.")).toBeAttached();
  await expect(conversation(page).getByText("Line 1.", { exact: true })).toBeInViewport();

  await panel(page).getByRole("button", { name: "Newest" }).click();
  await expect(conversation(page).getByText("Line 60.")).toBeInViewport();
  await expect(panel(page).getByRole("button", { name: "Newest" })).toHaveCount(0);
});

test("is usable in the dark theme", async ({ page, seed, language }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, seed);
  const held = gate();
  language.says(
    [{ thinking: "Looking." }, search],
    [{ text: `See [Router](node:${short(ROUTER)}), [docs](https://example.com) and \`code\`.` }, { wait: held.wait }],
  );
  await page.keyboard.press("a");
  await ask(page, "Show me.");
  await expect(conversation(page)).toContainText("See Router");
  await expectAccessible(page, RULES);
  held.open();
  await expect(conversation(page).getByRole("button", { name: /^Worked/ })).toBeVisible();
  await expectAccessible(page, RULES);
});

const lines = (from: number, count: number) => Array.from({ length: count }, (_, i) => `Line ${from + i}.`).join("\n\n");
const at = (page: Page, id: string) => card(page, id).getAttribute("style");

test("keeps the keyboard in the chat when a pressed button goes", async ({ page, seed, language }) => {
  await open(page, seed);
  await card(page, ROUTER).click();
  const before = await at(page, ROUTER);
  language.says(
    [{ text: lines(1, 40) }],
    refused(400, "nonsense"),
    [{ text: "Here." }],
    ...Array.from({ length: 25 }, () => [{ call: "describe_model", input: {} }]),
    [{ text: "Finished." }],
  );
  await page.keyboard.press("a");
  await ask(page, "Count.");
  await expect(conversation(page).getByText("Line 40.")).toBeInViewport();
  await conversation(page).evaluate((element) => element.scrollTo(0, 0));

  await panel(page).getByRole("button", { name: "Newest" }).click();
  await expect(conversation(page)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  expect(await at(page, ROUTER)).toBe(before);

  await ask(page, "Fail.");
  await conversation(page).getByRole("button", { name: "Try again" }).click();
  await expect(field(page)).toBeFocused();
  await expect(conversation(page)).toContainText("Here.");

  await ask(page, "Loop.");
  await conversation(page).getByRole("button", { name: "Go on" }).click();
  await expect(field(page)).toBeFocused();
  await expect(conversation(page)).toContainText("Finished.");

  await panel(page).getByRole("button", { name: "New conversation" }).click();
  await expect(field(page)).toBeFocused();
});

test("keeps the keyboard in the field after its buttons, and a double click on Send only sends", async ({ page, seed, language }) => {
  await open(page, seed);
  const held = gate();
  language.says([{ text: "Half. " }, { wait: held.wait }]);
  await card(page, ROUTER).click();
  await page.keyboard.press("a");

  await panel(page).getByRole("button", { name: "Leave the selection out" }).click();
  await expect(field(page)).toBeFocused();
  await field(page).fill("Tell me.");
  await panel(page).getByRole("button", { name: "Send" }).dblclick();
  await expect(conversation(page)).toContainText("Half.");
  await expect(panel(page).getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(conversation(page)).not.toContainText("Stopped.");
  // One button in two guises, which keeps the keyboard.
  await expect(panel(page).getByRole("button", { name: "Stop" })).toBeFocused();

  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect(conversation(page)).toContainText("Stopped.");
  await expect(panel(page).getByRole("button", { name: "Send" })).toBeFocused();
});

test("stays where it was scrolled to, however little, and follows its own size", async ({ page, seed, language }) => {
  await open(page, seed);
  const held = gate();
  language.says([{ text: `${lines(1, 30)}\n\n` }, { wait: held.wait }, { text: lines(31, 5) }]);
  await page.keyboard.press("a");
  await ask(page, "Count.");
  const last = conversation(page).getByText("Line 30.");
  await expect(last).toBeInViewport();

  const top = () => conversation(page).evaluate((element) => element.scrollTop);
  await conversation(page).hover();
  await page.mouse.wheel(0, -8);
  await expect(panel(page).getByRole("button", { name: "Newest" })).toBeVisible();
  const where = await top();
  held.open();
  await expect(conversation(page).getByText("Line 35.")).toBeAttached();
  // Not pulled to the new end. The wheel may still have been on its way up.
  expect(await top()).toBeLessThanOrEqual(where);

  await panel(page).getByRole("button", { name: "Newest" }).click();
  await expect(panel(page).getByRole("button", { name: "Stop" })).toHaveCount(0);
  // The field grows, and takes its room from the list, as a phone's keyboard would.
  const below = () => conversation(page).evaluate((element) => Math.round(element.scrollHeight - element.scrollTop - element.clientHeight));
  const tall = await conversation(page).evaluate((element) => element.clientHeight);
  await field(page).fill("one\ntwo\nthree\nfour\nfive\nsix");
  await expect.poll(() => conversation(page).evaluate((element) => element.clientHeight)).toBeLessThan(tall - 40);
  await expect.poll(below).toBe(0);
  await field(page).fill("");

});

test("asks again for the settings, when they cannot be had at first", async ({ page, seed, problems }) => {
  problems.allow(/Failed to load resource/);
  let asked = 0;
  await page.route("**/api/settings", (route) => (asked++ === 0 ? route.abort("connectionreset") : route.continue()));

  await open(page, seed);

  await expect(chatButton(page)).toBeVisible();
});

test("says again what goes to whom, when that is someone else", async ({ page, seed, stack }) => {
  await page.addInitScript(() => localStorage.setItem("strata.chat.privacy-seen", "another.example"));
  await open(page, seed);

  await chatButton(page).click();

  await expect(conversation(page)).toContainText(`goes to ${stack.sentTo}`);
});

test("closes by the button that opened it", async ({ page, seed }) => {
  await open(page, seed);
  await card(page, ROUTER).click();
  await chatButton(page).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute("enterkeyhint", "send");

  await chatButton(page).click();

  await expect(panel(page)).toHaveCount(0);
});

test("keeps the keyboard in the panel when the chat is tried for again", async ({ page, seed, problems }) => {
  problems.allow(/Failed to load resource|dynamically imported module/);
  await page.route("**/assets/ChatPanel-*.js", (route) => route.abort("connectionreset"));
  await open(page, seed);
  await chatButton(page).click();

  await panel(page).getByRole("button", { name: "Try again" }).click();

  await expect.poll(() => page.evaluate(() => document.activeElement!.closest("[data-no-letters]") !== null)).toBe(true);
});

test("says that the server could not be reached, and not the language model", async ({ page, seed, context, problems }) => {
  await open(page, seed);
  problems.allow(/Failed to load resource|ERR_INTERNET_DISCONNECTED/);
  await page.keyboard.press("a");
  await context.setOffline(true);

  await ask(page, "Hello?");

  await expect(conversation(page)).toContainText("The server could not be reached.");
  await expect(conversation(page)).not.toContainText("language model");
  await expect(conversation(page).getByRole("button", { name: "Try again" })).toBeVisible();
  await context.setOffline(false);
});

test("keeps what is typed and not sent through a reload, until it is sent", async ({ page, seed, language }) => {
  await open(page, seed);
  await page.keyboard.press("a");
  await field(page).fill("Half a thought");

  await page.reload();
  await chatButton(page).click();
  await expect(field(page)).toHaveValue("Half a thought");

  language.says([{ text: "Heard." }]);
  await field(page).press("Enter");
  await expect(conversation(page)).toContainText("Heard.");
  await page.reload();
  await chatButton(page).click();
  await expect(conversation(page)).toContainText("Heard.");
  await expect(field(page)).toHaveValue("");
});
