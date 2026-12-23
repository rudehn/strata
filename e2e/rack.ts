// A made-up model three levels deep, for what layers do.
import { randomUUID } from "node:crypto";
import type { Operation } from "@strata/core";
import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";
import type { test } from "./fixtures.ts";

export type Seeding = Parameters<Parameters<typeof test>[2]>[0]["seed"];

export const ID = {
  laptop: randomUUID(),
  router: randomUUID(),
  rack: randomUUID(),
  backup: randomUUID(),
  server: randomUUID(),
  switch: randomUUID(),
  database: randomUUID(),
  web: randomUUID(),
};

export const node = (id: string, name: string, x: number | null, y: number | null, parentId: string | null = null): Operation => ({
  op: "addNode",
  node: { id, parentId, type: "", name, description: "", properties: {}, x, y, width: 184, height: 64 },
});

export const edge = (sourceId: string, targetId: string, name = ""): Operation => ({
  op: "addEdge",
  edge: { id: randomUUID(), sourceId, targetId, type: "", name, properties: {} },
});

/**
 * At the top a Laptop, a Router, a Rack and a Backup; in the Rack a Server and a Switch; in the Server a Web app and a
 * Database. The Laptop reaches both things in the Server, and the Database sends to the Backup.
 */
export const RACK: Operation[] = [
  node(ID.laptop, "Laptop", 0, 0),
  node(ID.router, "Router", 0, 240),
  node(ID.rack, "Rack", 400, 120),
  node(ID.backup, "Backup", 800, 120),
  node(ID.server, "Server", 0, 0, ID.rack),
  node(ID.switch, "Switch", 0, 240, ID.rack),
  node(ID.web, "Web app", 0, 0, ID.server),
  node(ID.database, "Database", 0, 240, ID.server),
  edge(ID.laptop, ID.web, "browses"),
  edge(ID.laptop, ID.database, "queries"),
  edge(ID.router, ID.switch, "uplink"),
  edge(ID.database, ID.backup, "dumps"),
  edge(ID.web, ID.database, "reads"),
];

/** Opens a model made of `operations` at the layer of one of its nodes, or at the top. */
export async function openRack(page: Page, seed: Seeding, layer?: string, operations: Operation[] = RACK): Promise<string> {
  const { id } = await seed.model("Home");
  await seed.change(id, operations);
  await page.goto(layer ? `/models/${id}/${layer}` : `/models/${id}`);
  await expect(page.getByRole("button", { name: "Add node" })).toBeVisible();
  return id;
}

export const card = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
export const connection = (page: Page, ends: string) =>
  page.getByRole("group", { name: `Connection from ${ends}` });
export const combined = (page: Page, count: number, ends: string) =>
  page.getByRole("group", { name: `${count} connections from ${ends}`, exact: true });
/** The names on the cards in view, stand-ins included. */
export const cards = (page: Page) => page.locator(".react-flow__node");
