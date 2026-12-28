import { routeLines } from "@strata/core/drawing";
import type { ElkNode } from "elkjs/lib/elk-api.js";
import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { judge, scoreOf, boxesOf } from "./score.ts";
import { arrange, atCorner, needsEngine, variationsOf } from "./arrange.ts";
import { createEngine } from "./engine.ts";
import type { LayoutInput, LayoutKind, Places } from "./input.ts";
import { cardId, holdsRules, inputOf, inventedLayers, randomLayers, randomOrders, SLOW } from "./testLayers.ts";

declare const MessageChannel: new () => {
  port1: { onmessage: (() => void) | null; close(): void };
  port2: { postMessage(message: null): void };
};

const grid = async (input: LayoutInput) => (await arrange(input, "grid", null))!;
/** How many cards stand in the top row. */
const columns = (places: Places) => {
  const top = Math.min(...[...places.values()].map(({ y }) => y));
  return [...places.values()].filter(({ y }) => y === top).length;
};

describe("the grid", () => {
  it("keeps the rules of every layout, and is the same in whatever order the layer is read", async () => {
    await fc.assert(
      fc.asyncProperty(randomLayers, randomOrders, async (layer, keys) => {
        const input = inputOf(layer);
        const places = await grid(input);
        holdsRules(input, places);
        expect(await grid(inputOf(layer, keys))).toEqual(places);
      }),
    );
  });

  it("has its cards in rows by type and then name, from the corner", async () => {
    const input = inputOf({
      cards: [
        { type: "store", name: "Ledger", x: 40, y: 80 },
        { type: "service", name: "Port 10", x: 400, y: 80 },
        { type: "service", name: "Port 2", x: 40, y: 400 },
      ],
    });
    const places = await grid(input);

    expect([places.get(cardId(2)), places.get(cardId(1)), places.get(cardId(0))]).toEqual([
      { x: 40, y: 80 },
      { x: 256, y: 80 },
      { x: 40, y: 176 },
    ]);
  });

  it("takes the number of columns that scores best", async () => {
    // Two side by side would be 1632 px wide, which does not fit.
    const places = await grid(inputOf({ cards: [{ width: 800 }, { width: 800 }] }));

    expect(columns(places)).toBe(1);
  });

  it("has as many columns as rows, more or less, where no other number scores better", async () => {
    const places = await grid(inputOf({ cards: [{}, {}, {}, {}] }));

    expect(columns(places)).toBe(2);
  });

  // Fewer columns of cards this wide would score better than the 13 that go with their number.
  const wide = (count: number) => inputOf({ cards: Array.from({ length: count }, () => ({ width: 400 })) });

  it("tries every number of columns up to 150 cards", async () => {
    expect(columns(await grid(wide(150)))).toBe(12);
  });

  it("tries only that number over 150 cards", async () => {
    expect(columns(await grid(wide(151)))).toBe(13);
  });

  it("gives up once the answer is no longer wanted", async () => {
    const stale = vi.fn(() => stale.mock.calls.length > 1);

    expect(await arrange(inputOf({ cards: [{}, {}] }), "grid", null, stale)).toBeNull();
    expect(stale).toHaveBeenCalledTimes(2);
  });

  it("is what every layout of a layer without lines comes out as", async () => {
    const input = inputOf({ cards: [{}, {}, {}], links: [[1, 1]] });
    const places = await grid(input);

    for (const kind of ["suggested", "right", "radial", "force"] as const) {
      expect(await arrange(input, kind, null)).toEqual(places);
    }
  });
});

const KINDS = ["suggested", "right", "radial", "force"] as const;
const engine = createEngine();
const laid = async (input: LayoutInput, kind: LayoutKind) => (await arrange(input, kind, engine))!;

/** The engine, with all that was asked of it. */
function watched() {
  const graphs: ElkNode[] = [];
  const layout = (graph: ElkNode) => {
    // Kept as it was asked, as the engine writes its answer into what it is given.
    graphs.push(JSON.parse(JSON.stringify(graph)) as ElkNode);
    return engine.layout(graph);
  };
  return { graphs, layout };
}

/** How many times the lines of a layer so arranged pass under a card. */
function under(input: LayoutInput, places: Places) {
  const routes = routeLines(input.lines, boxesOf(input, places));
  return [...routes.values()].reduce((sum, { gaps }) => sum + gaps.length, 0);
}

describe("the other layouts", () => {
  const input = inputOf({ cards: [{}, {}], links: [[0, 1]] });

  // Fewer runs than the grid's, as the engine takes a moment.
  it.each(KINDS)(
    "%s keeps the rules of every layout, and is the same in whatever order the layer is read",
    async (kind) => {
      await fc.assert(
        fc.asyncProperty(randomLayers, randomOrders, async (layer, keys) => {
          const input = inputOf(layer);
          const places = await laid(input, kind);
          holdsRules(input, places);
          expect(await laid(inputOf(layer, keys), kind)).toEqual(places);
        }),
        { numRuns: 12 },
      );
    },
    SLOW,
  );

  it(
    "suggested never scores worse than the plain layered layout",
    async () => {
      await fc.assert(
        fc.asyncProperty(randomLayers, async (layer) => {
          const input = inputOf(layer);
          const plain = variationsOf(input, "right", engine)[0]!;
          const places = atCorner(input, await plain.lay());
          expect(scoreOf(input, await laid(input, "suggested"))).toBeLessThanOrEqual(scoreOf(input, places));
        }),
        { numRuns: 12 },
      );
    },
    SLOW,
  );

  it("need the engine where there are lines, but for Radial", { timeout: SLOW }, async () => {
    expect(needsEngine(input, "suggested")).toBe(true);
    expect(needsEngine(input, "right")).toBe(true);
    expect(needsEngine(input, "force")).toBe(true);
    expect(needsEngine(input, "radial")).toBe(false);
    expect(needsEngine(input, "grid")).toBe(false);
    for (const kind of ["suggested", "right", "force"] as const) expect(needsEngine(inputOf({ cards: [{}] }), kind)).toBe(false);
    await expect(arrange(input, "right", null)).rejects.toThrow("needs the engine");
    holdsRules(input, (await arrange(input, "radial", null))!);
  });
});

describe("a large layer", () => {
  /** Cards in pairs, with a line between the two. */
  const pairs = (cards: number, linesEach: number) =>
    inputOf({
      cards: Array.from({ length: cards }, () => ({})),
      links: Array.from({ length: 4 }, (_, pair) =>
        Array.from({ length: linesEach }, (): [number, number] => [pair * 2, pair * 2 + 1]),
      ).flat(),
    });

  it.each([
    ["over 150 cards", pairs(151, 1)],
    ["over 300 lines", pairs(8, 76)],
  ])(
    "%s gets the plain variation alone, which is one call of the engine for each group",
    async (_, input) => {
      const engine = watched();
      holdsRules(input, (await arrange(input, "right", engine))!);

      expect(engine.graphs).toHaveLength(4);
    },
    SLOW,
  );

  it("is not one of 150 cards and 300 lines", async () => {
    const engine = watched();
    await arrange(pairs(150, 75), "right", engine);

    // Three ways of placing and two gaps, for each of four groups.
    expect(engine.graphs).toHaveLength(24);
  }, SLOW);
});

describe("a layer whose lines have names", () => {
  const named = inputOf({ cards: [{}, {}, {}], links: [[0, 1, "reads"], [1, 2, "writes"]] });
  const bare = inputOf({ cards: [{}, {}, {}], links: [[0, 1], [1, 2]] });

  it.each(["suggested", "right"] as const)(
    "has the four variations of %s that score best laid out twice more, with wider columns",
    async (kind) => {
      const [with_, without] = [watched(), watched()];
      await arrange(named, kind, with_);
      await arrange(bare, kind, without);

      expect(with_.graphs).toHaveLength(without.graphs.length + 8);
      const between = with_.graphs.slice(-8).map((graph) => graph.layoutOptions!["elk.layered.spacing.nodeNodeBetweenLayers"]);
      expect(new Set(between)).toEqual(new Set(["200", "264"]));
    },
    SLOW,
  );

  /** Named lines between cards in pairs, four pairs of them, among this many cards. */
  const namedPairs = (cards: number, linesEach: number) =>
    inputOf({
      cards: Array.from({ length: cards }, () => ({})),
      links: Array.from({ length: 4 }, (_, pair) =>
        Array.from({ length: linesEach }, (): [number, number, string] => [pair * 2, pair * 2 + 1, "reads"]),
      ).flat(),
    });

  it.each([
    ["over 100 cards", namedPairs(101, 1), 24],
    ["over 200 lines", namedPairs(8, 51), 24],
    ["of 100 cards and 200 lines", namedPairs(100, 50), 24 + 32],
  ])(
    "%s is laid out wider only while it is small enough to be quick",
    async (_, input, calls) => {
      const engine = watched();
      await arrange(input, "right", engine);

      expect(engine.graphs).toHaveLength(calls);
    },
    SLOW,
  );
});

describe("an answer no longer wanted", { timeout: SLOW }, () => {
  it("is given up after the first variation, without asking the engine again", async () => {
    const engine = watched();
    const stale = vi.fn(() => stale.mock.calls.length > 1);

    expect(await arrange(inputOf(inventedLayers.chain), "suggested", engine, stale)).toBeNull();
    expect(engine.graphs).toHaveLength(1);
  });

  it("is given up between the variations with wider columns too", async () => {
    const named = inputOf({ cards: [{}, {}, {}], links: [[0, 1, "reads"], [1, 2, "writes"]] });
    const bare = watched();
    await arrange(inputOf({ cards: [{}, {}, {}], links: [[0, 1], [1, 2]] }), "suggested", bare);
    const engine = watched();
    // Not until the first of the wider ones has been asked of the engine.
    const stale = () => engine.graphs.length > bare.graphs.length;

    expect(await arrange(named, "suggested", engine, stale)).toBeNull();
    expect(engine.graphs).toHaveLength(bare.graphs.length + 1);
  });

  it("is heard of from a message, also where there is no engine to wait for", async () => {
    const { port1, port2 } = new MessageChannel();
    let wanted = true;
    port1.onmessage = () => (wanted = false);
    port2.postMessage(null);

    expect(await arrange(inputOf(inventedLayers.chain), "radial", null, () => !wanted)).toBeNull();
    port1.close();
  });
});

describe("the invented layers", () => {
  it(
    "keep the scores they had, so that a change of weights or of the engine is noticed",
    async () => {
      const scores: Record<string, Record<string, string>> = {};
      for (const [name, layer] of Object.entries(inventedLayers)) {
        const input = inputOf(layer);
        scores[name] = {};
        for (const kind of [...KINDS, "grid" as const]) {
          const places = await laid(input, kind);
          holdsRules(input, places);
          scores[name][kind] = scoreOf(input, places).toFixed(1);
        }
      }

      expect(scores).toMatchInlineSnapshot(`
        {
          "chain": {
            "force": "7.8",
            "grid": "2.2",
            "radial": "5.6",
            "right": "8.1",
            "suggested": "8.1",
          },
          "groups": {
            "force": "3.1",
            "grid": "10.5",
            "radial": "2.3",
            "right": "3.8",
            "suggested": "3.8",
          },
          "hub": {
            "force": "3.0",
            "grid": "42.2",
            "radial": "6.5",
            "right": "13.8",
            "suggested": "4.0",
          },
          "loop": {
            "force": "2.2",
            "grid": "2.2",
            "radial": "4.7",
            "right": "7.4",
            "suggested": "7.4",
          },
          "loose": {
            "force": "0.0",
            "grid": "0.0",
            "radial": "0.0",
            "right": "0.0",
            "suggested": "0.0",
          },
          "namedHub": {
            "force": "32.6",
            "grid": "100.7",
            "radial": "45.2",
            "right": "6.7",
            "suggested": "6.7",
          },
          "outside": {
            "force": "74.0",
            "grid": "61.9",
            "radial": "74.0",
            "right": "15.3",
            "suggested": "15.3",
          },
        }
      `);
    },
    SLOW,
  );

  it("have a hub with readable names in Suggested, which the score without names would not give", { timeout: SLOW }, async () => {
    const input = inputOf(inventedLayers.namedHub);
    const bare = { ...input, lines: input.lines.map(({ id, sourceId, targetId }) => ({ id, sourceId, targetId })) };
    const unread = (places: Places) => {
      const { hidden, cut, cards, names, heads, through, near } = judge(input, places);
      return hidden + cut + cards + names + heads + through + near;
    };

    expect(unread(await laid(bare, "suggested"))).toBeGreaterThan(3);
    expect(unread(await laid(input, "suggested"))).toBe(0);
  });

  it("have a chain go from left to right", { timeout: SLOW }, async () => {
    const places = await laid(inputOf(inventedLayers.chain), "right");
    const lefts = [0, 1, 2, 3, 4].map((index) => places.get(cardId(index))!.x);

    expect(lefts).toEqual([...new Set(lefts)].sort((a, b) => a - b));
  });

  it("have a hub with some of its cards on each side in Suggested", { timeout: SLOW }, async () => {
    const places = await laid(inputOf(inventedLayers.hub), "suggested");
    const middle = places.get(cardId(0))!.x;
    const others = inventedLayers.hub.cards.slice(1).map((_, index) => places.get(cardId(index + 1))!.x);

    expect(others.some((x) => x < middle)).toBe(true);
    expect(others.some((x) => x > middle)).toBe(true);
  });

  it.each([
    ["suggested", 2],
    ["right", 1],
  ] as const)("have the cards of a hub read by name down each column in %s", { timeout: SLOW }, async (kind, sides) => {
    const places = await laid(inputOf(inventedLayers.hub), kind);
    const columns = new Map<number, { name: string; y: number }[]>();
    for (const [index, { name }] of inventedLayers.hub.cards.entries()) {
      // The first card is the hub itself.
      if (index === 0) continue;
      const { x, y } = places.get(cardId(index))!;
      columns.set(x, [...(columns.get(x) ?? []), { name, y }]);
    }

    expect(columns.size).toBe(sides);
    for (const column of columns.values()) {
      const names = column.sort((a, b) => a.y - b.y).map(({ name }) => name);
      expect(names).toEqual([...names].sort());
    }
  });

  it("have no line under a card in Suggested of the layer with cards outside", { timeout: SLOW }, async () => {
    const input = inputOf(inventedLayers.outside);

    expect(under(input, await laid(input, "suggested"))).toBe(0);
  });
});
