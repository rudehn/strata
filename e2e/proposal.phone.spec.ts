// The card of a proposal on a small phone, where there is room for little else: what is pressed is always all in view.
import type { Locator, Page } from "@playwright/test";
import { ask, card, chatButton, conversation, DISK, field, open, panel, RACK, ROUTER, short } from "./chatting.ts";
import { atRest, expect, expectAccessible, test } from "./fixtures.ts";
import type { Language } from "./language.ts";

const ANSWER = "I added a spare disk at the top, and removed Rack with what was in it.";
/** One addition, and the removal of a container. */
const CHANGES = [
  { do: "add_node", as: "new:spare", inside: null, name: "Spare disk", x: 0, y: 240 },
  { do: "remove_node", node: short(RACK) },
];

const proposalCard = (page: Page) => panel(page).getByRole("region", { name: "Proposal" });
const button = (page: Page, name: string | RegExp) => proposalCard(page).getByRole("button", { name, exact: true });
const layerLines = (page: Page) => button(page, /^(At the top|In .+): .*(added|changed|moved|removed)$/);
const wholly = (locator: Locator) => expect(locator).toBeInViewport({ ratio: 0.99 });

/** Opens the chat with a card selected, and has it propose. */
async function proposeWithSelection(page: Page, language: Language, changes: unknown[]): Promise<void> {
  await card(page, ROUTER).tap();
  await chatButton(page).or(panel(page).getByRole("tab", { name: "Chat" })).first().tap();
  language.says([{ call: "propose_changes", input: { changes } }], [{ text: ANSWER }]);
  await field(page).tap();
  await ask(page, "Tidy this up.");
  await expect(proposalCard(page)).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "New conversation" })).toBeVisible();
  await atRest(page);
}

/** That nothing round the button scrolls it, so that it cannot be scrolled out of sight. */
const stands = (locator: Locator) =>
  locator.evaluate((element) => {
    for (let at = element.parentElement; at; at = at.parentElement) {
      if (at.scrollHeight > at.clientHeight + 1 && getComputedStyle(at).overflowY !== "visible") return false;
    }
    return true;
  });

for (const [width, height] of [
  [390, 664],
  [375, 553],
] as const) {
  test.describe(`at ${width} by ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

    for (const scheme of ["light", "dark"] as const) {
      test(`shows what there is to press, what goes and what is done in the ${scheme} theme`, async ({ page, seed, language }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, seed);
        await proposeWithSelection(page, language, CHANGES);

        await expect(panel(page)).toContainText("About: Router");
        // Not cut short to nothing beside the buttons of its row.
        const whole = panel(page).getByText("About: Router");
        expect(await whole.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        await wholly(button(page, "Accept"));
        await wholly(button(page, "Discard"));
        await wholly(proposalCard(page).getByText(/would be removed in all/));
        await wholly(layerLines(page).first());
        for (const name of ["Accept", "Discard"]) expect(await stands(button(page, name))).toBe(true);
        if (height > 600) await wholly(conversation(page).getByText(ANSWER));

        const sheet = (await panel(page).boundingBox())!;
        expect(Math.abs(sheet.height - height * 0.75)).toBeLessThanOrEqual(1);
        // The keyboard is put away, and not left to the canvas.
        await expect(conversation(page)).toBeFocused();
        expect((await field(page).boundingBox())!.height).toBeLessThan(48);
        const [about, anew] = await Promise.all(
          [panel(page).getByText("About: Router"), panel(page).getByRole("button", { name: "New conversation" })].map(
            async (each) => (await each.boundingBox())!,
          ),
        );
        expect(Math.abs(about!.y + about!.height / 2 - (anew!.y + anew!.height / 2))).toBeLessThanOrEqual(2);
        // What shows at the end of the conversation is the end of the answer, not the count of tokens.
        const tokens = conversation(page).getByText(/^Tokens used/);
        expect((await tokens.boundingBox())!.y).toBeLessThan((await conversation(page).getByText(ANSWER).boundingBox())!.y);
        await page.screenshot({ path: `/tmp/strata-final/proposal-${width}x${height}-${scheme}.png` });
        await expectAccessible(page, ["region"]);
      });
    }

    test("says how many layers there are when not all are in view", async ({ page, seed, language }) => {
      await open(page, seed);
      await proposeWithSelection(page, language, [
        ...CHANGES.slice(0, 1),
        { do: "add_node", as: "new:shelf", inside: short(RACK), name: "Shelf", x: 0, y: 200 },
        { do: "add_node", as: "new:sector", inside: short(DISK), name: "Sector", x: 0, y: 0 },
        { do: "remove_node", node: short(ROUTER) },
      ]);

      await wholly(proposalCard(page).getByText("It touches 3 layers."));
      await wholly(proposalCard(page).getByText(/would be removed in all/));
      await wholly(layerLines(page).first());
      await wholly(button(page, "Accept"));
      await wholly(button(page, "Discard"));
      await page.screenshot({ path: `/tmp/strata-final/layers-${width}x${height}-light.png` });
    });

    for (const scheme of ["light", "dark"] as const) {
      test(`keeps the buttons in view through what can go wrong in the ${scheme} theme`, async ({ page, seed, language, context, problems }) => {
        problems.allow(/Failed to load resource|ERR_INTERNET_DISCONNECTED/);
        await page.emulateMedia({ colorScheme: scheme });
        const id = await open(page, seed);
        await proposeWithSelection(page, language, [{ do: "change_node", node: short(DISK), name: "Vault" }, ...CHANGES.slice(0, 1)]);
        await expect(proposalCard(page)).toContainText("Main disk: name becomes “Vault”");
        const shot = async (name: string) => {
          await atRest(page);
          await page.screenshot({ path: `/tmp/strata-final/${name}-${width}x${height}-${scheme}.png` });
          await expectAccessible(page, ["region"]);
        };
        await shot("value");

        await context.setOffline(true);
        await button(page, "Accept").tap();
        await expect(panel(page)).toContainText("the server could not be reached");
        await wholly(button(page, "Accept"));
        await wholly(button(page, "Discard"));
        await shot("unreachable");
        // Back online the model is read again. Changed before that read, the card would offer "Accept anyway" by the time
        // of the tap that is to be refused.
        const reread = page.waitForResponse((response) => response.url().endsWith(`/api/models/${id}`));
        await context.setOffline(false);
        await reread;

        await seed.change(id, [{ op: "updateNode", id: DISK, set: { name: "Tape" } }]);
        await button(page, "Accept").tap();
        await expect(button(page, "Accept anyway")).toBeVisible();
        for (const name of ["Accept anyway", "Ask again", "Discard"]) await wholly(button(page, name));
        const tops = await Promise.all(["Accept anyway", "Discard"].map(async (name) => (await button(page, name).boundingBox())!.y));
        expect(tops[0]).toBe(tops[1]);
        await shot("changed");

        await seed.change(id, [{ op: "updateNode", id: DISK, set: { name: "Drum" } }]);
        await button(page, "Accept anyway").tap();
        await wholly(proposalCard(page).getByText("It has changed again since."));
        for (const name of ["Accept anyway", "Ask again", "Discard"]) await wholly(button(page, name));
        await shot("again");
      });
    }
  });
}

test.describe("undoing on a phone", () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  test("says one thing at a time", async ({ page, seed, language }) => {
    await open(page, seed);
    await chatButton(page).tap();
    // In another layer, so that taking it back and making it again each have something to say.
    const inside = { do: "change_node", node: short(DISK), name: "Vault" };
    language.says([{ call: "propose_changes", input: { changes: [inside] } }], [{ text: ANSWER }]);
    await ask(page, "Rename the disk.");
    await button(page, "Accept").tap();
    await expect(conversation(page)).toContainText("Accepted");
    await panel(page).getByRole("button", { name: "Close" }).tap();
    await page.locator("[data-canvas]").focus();

    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByText("Undone: Accept proposal")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Shift+z");

    await expect(page.getByText("Redone: Accept proposal")).toBeVisible();
    // Well within the time that a message lasts by itself.
    await expect(page.getByText("Undone: Accept proposal")).toHaveCount(0, { timeout: 3000 });
    await atRest(page);
    await page.screenshot({ path: "/tmp/strata-final/redone-390x664-light.png" });
  });
});

// Too short for all of the card beside the field: what is over it scrolls, and what is pressed stays.
test.describe("on a phone held sideways, 667 by 375", () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });

  test("keeps the buttons of a proposal in view", async ({ page, seed, language }) => {
    await open(page, seed);
    await proposeWithSelection(page, language, CHANGES);

    await wholly(button(page, "Accept"));
    await wholly(button(page, "Discard"));
    await page.screenshot({ path: "/tmp/strata-final/proposal-667x375-light.png" });
    await expectAccessible(page, ["region"]);
  });
});
