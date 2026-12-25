// Without a language model the editor is as it was: no chat, and nothing of its code is fetched.
import { expect, test } from "./fixtures.ts";
import { card, chatButton, open, panel, ROUTER } from "./chatting.ts";

test.use({ chat: false });

test("has no chat where none is set up, and downloads none of its code", async ({ page, seed }) => {
  const fetched: string[] = [];
  page.on("request", (request) => fetched.push(new URL(request.url()).pathname));
  await open(page, seed);
  await card(page, ROUTER).click();
  await expect(panel(page).getByRole("heading", { name: "Node" })).toBeVisible();

  await expect(chatButton(page)).toHaveCount(0);
  await expect(panel(page).getByRole("tab")).toHaveCount(0);
  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("a");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).not.toContainText("Open the chat");
  expect(fetched.filter((path) => /chat/i.test(path))).toEqual([]);
});
