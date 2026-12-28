// Arranging a layer whose lines have names: Suggested leaves room for them, and a name that changes is taken into account.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { arrange, keep, OFFICE, open, places, refresh, shown } from "./arranging.ts";
import { expect, test } from "./fixtures.ts";
import { edge, node } from "./rack.ts";

const SERVICES = ["Accounts", "Billing", "Catalog", "Mailer", "Orders", "Reports", "Search", "Wishes"];
const ASKS = [
  "signs people in",
  "asks for invoices",
  "lists what is sold",
  "sends notices through",
  "places orders with",
  "reads totals from",
  "looks things up in",
  "keeps sessions in",
];

/** A gateway with a named line to each of eight services, which all write to one store. */
function hub(): Operation[] {
  const [gateway, audit] = [randomUUID(), randomUUID()];
  const services = SERVICES.map((name, at) => ({ id: randomUUID(), name, at }));
  return [
    node(OFFICE, "Office", 0, 0),
    node(gateway, "Gateway", 0, 0, OFFICE),
    node(audit, "Audit", 800, 0, OFFICE),
    ...services.map(({ id, name, at }) => node(id, name, 400, at * 96, OFFICE)),
    ...services.map(({ id, at }) => edge(gateway, id, ASKS[at])),
    ...services.map(({ id }) => edge(id, audit, "writes audit entries to")),
  ];
}

/** Waits for the names to stop moving once the preview has gone. */
async function atRestOfNames(page: Page): Promise<void> {
  let last = "";
  await expect.poll(async () => last === (last = await page.locator(".react-flow__edgelabel-renderer").innerHTML())).toBe(true);
}

test("after Keep of Suggested every name of a hub shows whole, clear of the cards and of the other names", async ({
  page,
  seed,
}) => {
  await open(page, seed, hub());
  await arrange(page);
  await keep(page).click();
  await expect(page.getByText("Arranged Office")).toBeVisible();
  await atRestOfNames(page);

  const names = page.locator(".strata-edge-name");
  await expect(names).toHaveCount(16);
  const found = await page.evaluate(() => {
    const boxes = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map((element) => ({
        text: element.textContent,
        box: element.getBoundingClientRect(),
      }));
    const named = boxes(".strata-edge-name");
    const meet = (a: DOMRect, b: DOMRect) =>
      a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const cut = [...document.querySelectorAll<HTMLElement>(".strata-edge-main, .strata-edge-ends > span")]
      .filter((row) => row.scrollWidth > row.clientWidth + 1 || row.scrollHeight > row.clientHeight + 1)
      .map((row) => row.textContent);
    const over = named.flatMap((one, index) => [
      ...named
        .slice(index + 1)
        .filter((other) => meet(one.box, other.box))
        .map((other) => `${one.text} over ${other.text}`),
      ...boxes(".react-flow__node")
        .filter((card) => meet(one.box, card.box))
        .map((card) => `${one.text} over the card ${card.text}`),
    ]);
    return { cut, over };
  });
  expect(found).toEqual({ cut: [], over: [] });
});

test("a connection renamed elsewhere during a preview has the layout worked out again", async ({ page, seed }) => {
  const [from, to] = [randomUUID(), randomUUID()];
  const line = edge(from, to, "") as Extract<Operation, { op: "addEdge" }>;
  const model = await open(page, seed, [
    node(OFFICE, "Office", 0, 0),
    node(from, "Ledger", 0, 0, OFFICE),
    node(to, "Report", 400, 0, OFFICE),
    line,
  ]);
  await arrange(page);
  const before = await places(page);

  // Too long for the room between two columns, which the columns are then made wider for.
  await seed.change(model, [
    {
      op: "updateEdge",
      id: line.edge.id,
      set: { name: "reconciles outstanding supplier invoices every night" },
    },
  ]);
  await refresh(page);

  await expect.poll(() => places(page)).not.toEqual(before);
  await shown(page);
  await expect(page.locator(".strata-edge-name")).toHaveText("reconciles outstanding supplier invoices every night");
});
