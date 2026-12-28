// Invented layers for the tests, and random ones. Each is what is inside one node of a small model, so that there can be
// things outside it.
import * as fc from "fast-check";
import { expect } from "vitest";
import { emptyGraph, layerView, overlaps, SNAP } from "@strata/core";
import type { Graph, LayerLine, Rect } from "@strata/core";
import { rowsOf } from "@strata/core/drawing";
import { edge, id, node } from "@strata/core/testFixtures";
import { layoutInput } from "./input.ts";
import type { LayoutInput, Places } from "./input.ts";

export interface Described {
  cards: { type?: string; name?: string; x?: number; y?: number; width?: number; height?: number }[];
  /** The names of nodes outside the layer. */
  outside?: string[];
  /** Connections, by where an end is in the cards followed by the outside nodes, and their names. */
  links?: [number, number, string?][];
}

/** Long enough for a test that runs the engine, on a busy machine. */
export const SLOW = 120_000;

const LAYER = 1;
/** The id of the card at this place in `cards`, and of the outside node at this place in `outside`. */
export const cardId = (index: number) => id(100 + index);
export const outsideId = (index: number) => id(200 + index);
const linkId = (index: number) => 1000 + index;
/** What the canvas writes on a line: its name, or how many connections it stands for. */
export const saidOn = ({ edges }: LayerLine) => rowsOf(edges.length > 1 ? `${edges.length} connections` : edges[0]!.name, "", true);

/** @param keys The order the model's nodes and connections are read in: by these, taken round and round. */
export function layerOf({ cards, outside = [], links = [] }: Described, keys: readonly number[] = [0]) {
  const shuffled = <T>(items: T[]) =>
    items
      .map((item, at) => ({ item, key: keys[at % keys.length]! }))
      .sort((a, b) => a.key - b.key)
      .map(({ item }) => item);
  const numberOf = (end: number) => (end < cards.length ? 100 + end : 200 + end - cards.length);
  const nodes = [
    node(LAYER),
    ...cards.map((fields, i) => node(100 + i, { parentId: id(LAYER), ...fields })),
    ...outside.map((name, i) => node(200 + i, { name })),
  ];
  const edges = links.map(([source, target, name = ""], i) =>
    edge(linkId(i), numberOf(source), numberOf(target), { name }),
  );
  const graph: Graph = {
    ...emptyGraph("Test"),
    nodes: new Map(shuffled(nodes).map((each) => [each.id, each])),
    edges: new Map(shuffled(edges).map((each) => [each.id, each])),
  };
  const view = layerView(graph, id(LAYER));
  const boxes = new Map<string, Rect>(view.nodes.map(({ id, x, y, width, height }) => [id, { x: x!, y: y!, width, height }]));
  return { view, boxes };
}

export function inputOf(described: Described, keys?: readonly number[]): LayoutInput {
  const { view, boxes } = layerOf(described, keys);
  return layoutInput(view, boxes, saidOn);
}

// Never on the 8 px grid, which what a person sizes by hand need not be.
const size = fc.integer({ min: 40, max: 400 }).filter((value) => value % 8 !== 0);
const word = fc.constantFrom("", "", "Alpha", "alpha", "Port 2", "Port 10", " Beta ");

// What a line may be called, from nothing to more than two rows of a label hold.
const said = fc.constantFrom(
  "",
  "",
  "uses",
  "reads from",
  "writes audit entries to",
  "asks for a page of the newest orders and waits for the answer to come back",
);

/** Layers with loops, loose cards, outside cards and names that are empty or alike, on lines too. */
export const randomLayers: fc.Arbitrary<Required<Described>> = fc.record({
  cards: fc.array(
    fc.record({
      type: fc.constantFrom("", "service", "store"),
      name: word,
      x: fc.integer({ min: -2000, max: 2000 }),
      y: fc.integer({ min: -2000, max: 2000 }),
      width: size,
      height: size,
    }),
    { minLength: 1, maxLength: 40 },
  ),
  outside: fc.array(word, { maxLength: 6 }),
  links: fc.array(fc.tuple(fc.nat(45), fc.nat(45), said), { maxLength: 30 }),
}).map(({ cards, outside, links }) => {
  const ends = cards.length + outside.length;
  return { cards, outside, links: links.map(([a, b, name]): [number, number, string] => [a % ends, b % ends, name]) };
});

/** The order for `layerOf`. */
export const randomOrders = fc.array(fc.nat(), { minLength: 1, maxLength: 80 });

/** What every layout has to keep to. */
export function holdsRules(input: LayoutInput, places: Places) {
  expect([...places.keys()].sort()).toEqual(input.cards.map(({ id }) => id));
  const boxes = input.cards.map(({ id, width, height }) => ({ ...places.get(id)!, width, height }));
  for (const { x, y } of boxes) {
    expect(Math.abs(x % SNAP)).toBe(0);
    expect(Math.abs(y % SNAP)).toBe(0);
  }
  for (const [i, box] of boxes.entries()) {
    const room = { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 };
    for (const other of boxes.slice(i + 1)) expect(overlaps(room, other)).toBe(false);
  }
  expect(Math.min(...boxes.map(({ x }) => x))).toBe(input.corner.x);
  expect(Math.min(...boxes.map(({ y }) => y))).toBe(input.corner.y);
}

const named = (type: string, ...names: string[]) => names.map((name) => ({ type, name }));
/** Lines from one card to each of these. */
const from = (source: number, ...targets: number[]) => targets.map((target): [number, number] => [source, target]);

/** Invented layers, each shaped to try one thing of a layout. */
export const inventedLayers = {
  /** One card with twelve others, each with no other line. */
  hub: {
    cards: [
      ...named("service", "Gateway"),
      ...named("store", "Ash", "Birch", "Cedar", "Elm", "Fir", "Hazel", "Larch", "Maple", "Oak", "Pine", "Rowan", "Yew"),
    ],
    links: from(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12),
  },
  /** A hub with a name on each of its lines, to eight cards that all lead on to one more. */
  namedHub: {
    cards: [
      ...named("service", "Gateway", "Accounts", "Billing", "Catalog", "Mailer", "Orders", "Reports", "Search", "Wishes"),
      ...named("store", "Audit"),
    ],
    links: [
      ...[
        "signs people in",
        "asks for invoices",
        "lists what is sold",
        "sends notices through",
        "places orders with",
        "reads totals from",
        "looks things up in",
        "keeps sessions in",
      ].map((name, i): [number, number, string] => [0, i + 1, name]),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((card): [number, number, string] => [card, 9, "writes audit entries to"]),
    ],
  },
  chain: {
    cards: named("service", "Intake", "Parse", "Check", "Store", "Report"),
    links: [[0, 1], [1, 2], [2, 3], [3, 4]],
  },
  loop: {
    cards: named("service", "Plan", "Build", "Try", "Learn"),
    links: [[0, 1], [1, 2], [2, 3], [3, 0]],
  },
  loose: {
    cards: [
      ...named("store", "Archive", "Backup", "Cache", "Depot"),
      ...named("service", "Echo", "Flag", "Gauge", "Herald", "Index"),
    ],
  },
  groups: {
    cards: [
      ...named("service", "Shop", "Cart", "Till", "Stock", "Post", "Sorter", "Van"),
      ...named("store", "Old ledger", "Spare", "Draft"),
    ],
    links: [...from(0, 1, 2, 3), [1, 2], [4, 5], [5, 6]],
  },
  /** Four cards with twenty lines to eight cards outside, half of which lead in and half of which are led to. */
  outside: {
    cards: named("service", "Orders", "Billing", "Shipping", "Notices"),
    outside: ["Web shop", "Phone app", "Partner feed", "Back office", "Bank", "Mail", "Courier", "Warehouse"],
    // Each outside card talks to neighbors in the chain of an order's way: placed, billed, shipped, told.
    links: [
      ...[[4, 0], [4, 1], [5, 0], [5, 1], [5, 2], [6, 1], [6, 2], [6, 3], [7, 2], [7, 3]],
      ...[[0, 8], [1, 8], [0, 9], [1, 9], [2, 9], [1, 10], [2, 10], [3, 10], [2, 11], [3, 11]],
    ] as [number, number][],
  },
} satisfies Record<string, Described>;
