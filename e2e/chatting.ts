// What the chat's browser tests share: a made-up model, and the chat in front of it.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";
import type { Seeding } from "./rack.ts";

export const [RACK, DISK, ROUTER, FEEDS] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
export const short = (id: string) => id.slice(0, 8);

const node = (id: string, name: string, x: number, parentId: string | null = null): Operation => ({
  op: "addNode",
  node: { id, parentId, type: "", name, description: "", properties: {}, x, y: 0, width: 184, height: 64 },
});

/** A rack with a disk in it, and a router that feeds the rack. */
const MODEL: Operation[] = [
  node(RACK, "Rack", 0),
  node(DISK, "Main disk", 0, RACK),
  node(ROUTER, "Router", 400),
  {
    op: "addEdge",
    edge: { id: FEEDS, sourceId: ROUTER, targetId: RACK, type: "network", name: "feeds", color: null, pattern: null, properties: {} },
  },
];

export async function open(page: Page, seed: Seeding): Promise<string> {
  const { id } = await seed.model("Workshop");
  await seed.change(id, MODEL);
  const settings = page.waitForResponse("**/api/settings");
  await page.goto(`/models/${id}`);
  await expect(card(page, ROUTER)).toBeVisible();
  // Until the page has heard that there is a chat, A does nothing.
  if (((await (await settings).json()) as { chat: unknown }).chat) await expect(chatButton(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return id;
}

export const card = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
export const panel = (page: Page) => page.getByRole("complementary");
export const field = (page: Page) => panel(page).getByRole("textbox", { name: "Message" });
export const conversation = (page: Page) => panel(page).getByRole("region", { name: "Conversation" });
/** Whether or not it says that a proposal is waiting. */
export const chatButton = (page: Page) => page.getByRole("button", { name: /^Chat(, a proposal is waiting)?$/ });

export async function ask(page: Page, text: string): Promise<void> {
  await field(page).fill(text);
  await field(page).press("Enter");
}
