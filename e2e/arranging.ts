// What the browser tests of arranging share: a made-up layer, and the preview of an arrangement of it.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { atRest, expect } from "./fixtures.ts";
import { edge, node, openRack } from "./rack.ts";
import type { Seeding } from "./rack.ts";

export const OFFICE = randomUUID();
export const ID = { cloud: randomUUID(), visitor: randomUUID() };
export const INSIDE = {
  gateway: randomUUID(),
  switch: randomUUID(),
  files: randomUUID(),
  mail: randomUUID(),
  printer: randomUUID(),
  scanner: randomUUID(),
};

/** An office with six things placed every which way, some connected to what is outside it. */
export const LAYER: Operation[] = [
  node(OFFICE, "Office", 0, 0),
  node(ID.cloud, "Cloud", 400, 0),
  node(ID.visitor, "Visitor", 0, 240),
  node(INSIDE.files, "Files", 0, 0, OFFICE),
  node(INSIDE.printer, "Printer", 240, 40, OFFICE),
  node(INSIDE.gateway, "Gateway", 480, 320, OFFICE),
  node(INSIDE.mail, "Mail", 40, 400, OFFICE),
  node(INSIDE.switch, "Switch", 280, 240, OFFICE),
  node(INSIDE.scanner, "Scanner", 560, 80, OFFICE),
  edge(ID.cloud, INSIDE.gateway, "internet"),
  edge(INSIDE.gateway, INSIDE.switch, "uplink"),
  edge(INSIDE.switch, INSIDE.files),
  edge(INSIDE.switch, INSIDE.mail),
  edge(INSIDE.switch, INSIDE.printer),
  edge(INSIDE.printer, INSIDE.files),
  edge(ID.visitor, INSIDE.printer, "prints"),
];

export const open = (page: Page, seed: Seeding, operations: Operation[] = LAYER, layer: string = OFFICE) =>
  openRack(page, seed, layer, operations);

export const button = (page: Page) => page.getByRole("button", { name: "Arrange", exact: true });
export const bar = (page: Page) => page.getByRole("group", { name: "Arrange", exact: true });
export const keep = (page: Page) => bar(page).getByRole("button", { name: "Keep" });
export const cancel = (page: Page) => bar(page).getByRole("button", { name: "Cancel" });
export const layout = (page: Page, name: string) => bar(page).getByRole("radio", { name, exact: true });
export const note = (page: Page) => page.locator("[data-preview-note]");
export const view = (page: Page) => page.locator(".react-flow__viewport").getAttribute("style");
export const panel = (page: Page) => page.getByRole("complementary");
export const canvasCard = (page: Page, name: string) => page.locator(".react-flow__node", { hasText: name }).first();

/** Where every card on the canvas is, in the model's pixels, by its name. */
export const places = (page: Page) =>
  page.locator(".react-flow__node").evaluateAll((all) =>
    Object.fromEntries(
      all
        .map((each) => [each.getAttribute("aria-label")!, (each as HTMLElement).style.transform] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );

/** Where the nodes are saved. */
export const saved = async (seed: Seeding, model: string) => {
  const { revision, nodes } = await seed.read(model);
  return { revision, places: Object.fromEntries(nodes.map(({ name, x, y }) => [name, [x, y]])) };
};

/** Waits for the layout that is chosen to be shown, and for cards and view to come to rest. */
export async function shown(page: Page): Promise<void> {
  await expect(keep(page)).toBeEnabled();
  await atRest(page);
  await still(page);
}

/** Waits for the view to stop moving. */
export async function still(page: Page): Promise<void> {
  let last: string | null = null;
  await expect.poll(async () => last === (last = await view(page))).toBe(true);
}

export async function arrange(page: Page): Promise<void> {
  await page.keyboard.press("l");
  await shown(page);
}
