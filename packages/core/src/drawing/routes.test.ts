import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Point, Rect } from "../geometry.ts";
import { edgePath, FAN, fanOut } from "./edgePaths.ts";
import type { Span } from "./edgePaths.ts";
import { Router, routeLines, hits, inside } from "./routes.ts";
import type { LineEnds, Route } from "./routes.ts";

const card = (x: number, y: number): Rect => ({ x, y, width: 184, height: 64 });
const line = (id: string, sourceId: string, targetId: string): LineEnds => ({ id, sourceId, targetId });
const ALL: Rect = { x: -1e9, y: -1e9, width: 2e9, height: 2e9 };

/** A repeatable stream of numbers from 0 up to 1. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Layer {
  cards: Map<string, Rect>;
  lines: LineEnds[];
}

/** A grid cards can stand on: how far apart its places are, how many it has across, and in all. */
interface Spacing {
  across: number;
  down: number;
  columns: number;
  places: number;
}

// Half the places empty.
const LOOSE: Spacing = { across: 400, down: 256, columns: 10, places: 100 };
// Side by side, with no row left empty.
const TIGHT: Spacing = { across: 256, down: 128, columns: 7, places: 50 };

/** 50 cards on random places of a grid, with 100 connections between any two of them. */
function randomLayer(seed: number, { across, down, columns, places }: Spacing): Layer {
  const next = random(seed);
  const free = Array.from({ length: places }, (_, i) => i);
  const layer: Layer = { cards: new Map(), lines: [] };
  for (let i = 0; i < 50; i++) {
    const [at] = free.splice(Math.floor(next() * free.length), 1) as [number];
    layer.cards.set(`c${i}`, card((at % columns) * across, Math.floor(at / columns) * down));
  }
  for (let i = 0; i < 100; i++) {
    const source = Math.floor(next() * 50);
    const target = (source + 1 + Math.floor(next() * 49)) % 50;
    layer.lines.push(line(`l${String(i).padStart(3, "0")}`, `c${source}`, `c${target}`));
  }
  return layer;
}

const SEEDS = Array.from({ length: 20 }, (_, seed) => seed);

/** Parents above the middle of their children, one row to a level. */
function tidyTree(branches: number, depth: number): Layer {
  const layer: Layer = { cards: new Map(), lines: [] };
  let leaves = 0;
  const place = (id: string, level: number): number => {
    let x: number;
    if (level === depth) x = leaves++ * 208;
    else {
      const children = Array.from({ length: branches }, (_, i) => {
        const child = `${id}.${i}`;
        layer.lines.push(line(child, id, child));
        return place(child, level + 1);
      });
      x = (children[0]! + children.at(-1)!) / 2;
    }
    layer.cards.set(id, card(x, level * 160));
    return x;
  };
  place("root", 0);
  return layer;
}

const covers = (box: Rect, { x, y }: Point, by: number) =>
  x > box.x - by && x < box.x + box.width + by && y > box.y - by && y < box.y + box.height + by;

/**
 * Where a drawn part of a line is within 8 px of a card it does not touch. The one exception: a line always touches its
 * own two cards, so its first and last 8 px are drawn whatever is near.
 */
function drawnOverCards({ cards, lines }: Layer, routes: ReadonlyMap<string, Route>): string[] {
  const offsets = fanOut(lines);
  const found: string[] = [];
  for (const { id, sourceId, targetId } of lines) {
    const route = routes.get(id)!;
    const self = sourceId === targetId;
    const path = edgePath(cards.get(sourceId)!, cards.get(targetId)!, offsets.get(id)!, self, route.bend);
    // How far along the line each of these points is.
    const points = Array.from({ length: 401 }, (_, i) => path.at(i / 400));
    const along = [0];
    for (let i = 1; i <= 400; i++) along.push(along[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
    for (const [from, to] of path.kept(route.gaps)) {
      for (let i = Math.ceil(from * 400); i <= to * 400; i++) {
        if (along[i]! <= 8.5 || along[400]! - along[i]! <= 8.5) continue;
        for (const [other, box] of cards) {
          if (other !== sourceId && other !== targetId && covers(box, points[i]!, 8)) found.push(`${id} over ${other}`);
        }
      }
    }
  }
  return found;
}

const gapped = (layer: Layer) =>
  [...routeLines(layer.lines, layer.cards).values()].filter(({ gaps }) => gaps.length > 0).length;

/** How many lines would have a gap if none were bent: those that come within 9 px of a card they do not join. */
function gappedIfStraight({ cards, lines }: Layer): number {
  const offsets = fanOut(lines);
  return lines.filter(({ id, sourceId, targetId }) => {
    const path = edgePath(cards.get(sourceId)!, cards.get(targetId)!, offsets.get(id)!);
    return Array.from({ length: 401 }, (_, i) => path.at(i / 400)).some((point) =>
      [...cards].some(([other, box]) => other !== sourceId && other !== targetId && covers(box, point, 9)),
    );
  }).length;
}

/** Cards anywhere, over one another too, and connections between them, some between the same two. */
const anyLayer = fc
  .record({
    places: fc.array(fc.tuple(fc.integer({ min: 0, max: 900 }), fc.integer({ min: 0, max: 600 })), { minLength: 2, maxLength: 14 }),
    ends: fc.array(fc.tuple(fc.nat(13), fc.nat(13)), { minLength: 1, maxLength: 20 }),
  })
  .map(({ places, ends }): Layer => {
    const cards = new Map(places.map(([x, y], i) => [`c${i}`, card(x, y)]));
    // Some from a card to itself.
    const lines = ends.map(([a, b], i) => line(`l${i}`, `c${a % places.length}`, `c${b % places.length}`));
    return { cards, lines };
  });

// Thousands of made-up cases, which a busy machine can take longer over than a test is given by default.
const SLOW = { timeout: 30_000 };

describe("routes of lines", SLOW, () => {
  it("bend a line round a card in its way, when a gentle bend is enough", () => {
    const cards = new Map([["a", card(0, 0)], ["b", card(640, 0)], ["in", card(320, 16)]]);

    const route = routeLines([line("1", "a", "b")], cards).get("1")!;

    expect(route.gaps).toEqual([]);
    // Upwards, which takes less, in steps of 12.
    expect(Math.abs(route.bend)).toBeGreaterThan(0);
    expect(Math.abs(route.bend) % 12).toBe(0);
    expect(drawnOverCards({ cards, lines: [line("1", "a", "b")] }, new Map([["1", route]]))).toEqual([]);
  });

  it("leave a line straight, with a gap on both sides of a card it cannot go round", () => {
    const cards = new Map([["a", card(0, 0)], ["b", card(640, 0)], ["in", { x: 320, y: -300, width: 184, height: 600 }]]);

    const route = routeLines([line("1", "a", "b")], cards).get("1")!;
    const path = edgePath(cards.get("a")!, cards.get("b")!, 0);

    expect(route.bend).toBe(0);
    expect(route.gaps).toHaveLength(1);
    const [[from, to]] = route.gaps as [Span];
    expect(path.at(from).x).toBeCloseTo(320 - 9, 3);
    expect(path.at(to).x).toBeCloseTo(504 + 9, 3);
  });

  it("leave a line with nothing in its way as it was", () => {
    const cards = new Map([["a", card(0, 0)], ["b", card(640, 0)], ["off", card(320, 200)]]);

    expect(routeLines([line("1", "a", "b")], cards).get("1")).toEqual({ bend: 0, gaps: [] });
  });

  it("bend the lines between the same two cards together, so that they stay apart", () => {
    const cards = new Map([["a", card(0, 0)], ["b", card(960, 0)], ["in", card(480, 16)]]);
    const lines = [line("1", "a", "b"), line("2", "b", "a"), line("3", "a", "b")];

    const routes = routeLines(lines, cards);
    const offsets = fanOut(lines);
    const middles = lines.map(
      ({ id, sourceId, targetId }) =>
        edgePath(cards.get(sourceId)!, cards.get(targetId)!, offsets.get(id)!, false, routes.get(id)!.bend).labelY,
    );
    middles.sort((a, b) => a - b);

    expect(middles[1]! - middles[0]!).toBeGreaterThanOrEqual(FAN - 1);
    expect(middles[2]! - middles[1]!).toBeGreaterThanOrEqual(FAN - 1);
    expect(drawnOverCards({ cards, lines }, routes)).toEqual([]);
  });

  it("leave gaps in a loop where it passes under another card, and keep its shape", () => {
    // The loop stands 30 px above its card, and the card over it ends 20 px above.
    const cards = new Map([["a", card(0, 100)], ["over", card(0, 16)]]);
    const lines = [line("1", "a", "a")];

    const route = routeLines(lines, cards).get("1")!;

    expect(route.bend).toBe(0);
    expect(route.gaps.length).toBeGreaterThan(0);
    expect(drawnOverCards({ cards, lines }, new Map([["1", route]]))).toEqual([]);
    expect(routeLines(lines, new Map([["a", card(0, 100)]])).get("1")).toEqual({ bend: 0, gaps: [] });
  });

  it("draw any layer's lines, loops and cards over one another too, clear of the cards they do not join", async () => {
    await fc.assert(
      fc.property(anyLayer, (layer) => {
        expect(drawnOverCards(layer, routeLines(layer.lines, layer.cards))).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it("work out only the lines asked for", () => {
    const { cards, lines } = randomLayer(1, LOOSE);

    const routes = routeLines(lines, cards, new Set(["l000", "l001"]));

    expect([...routes.keys()].sort()).toEqual(["l000", "l001"]);
    const all = routeLines(lines, cards);
    expect(routes.get("l000")).toEqual(all.get("l000"));
  });

  it.each([
    ["loose", LOOSE],
    ["tight", TIGHT],
    ["tight and half empty", { across: 256, down: 128, columns: 10, places: 100 }],
  ])("never draw a part of a line within 8 px of a card it does not touch, in a %s layer", (_, spacing) => {
    for (const seed of SEEDS.slice(0, 8)) {
      const layer = randomLayer(seed, spacing);
      expect(drawnOverCards(layer, routeLines(layer.lines, layer.cards))).toEqual([]);
    }
  });

  it("do not depend on the order of lines or cards, and are the same each time", async () => {
    await fc.assert(
      fc.property(anyLayer, fc.integer(), (layer, seed) => {
        const next = random(seed);
        const shuffled = <T>(all: readonly T[]) => all.map((item) => [next(), item] as const).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
        const first = routeLines(layer.lines, layer.cards);
        const again = routeLines(shuffled(layer.lines), new Map(shuffled([...layer.cards])));
        expect([...again].sort()).toEqual([...first].sort());
      }),
    );
  });

  it("have gaps only of straight lines, in order and within the line, and bends no larger than allowed", async () => {
    await fc.assert(
      fc.property(anyLayer, ({ cards, lines }) => {
        for (const [id, { bend, gaps }] of routeLines(lines, cards)) {
          const { sourceId, targetId } = lines.find((each) => each.id === id)!;
          const { chord } = edgePath(cards.get(sourceId)!, cards.get(targetId)!, 0, sourceId === targetId);
          expect(Math.abs(bend)).toBeLessThanOrEqual(Math.min(240, Math.hypot(chord.x, chord.y) / 3) + 1e-9);
          if (gaps.length > 0 || sourceId === targetId) expect(bend).toBe(0);
          gaps.forEach(([from, to], i) => {
            expect(from).toBeGreaterThanOrEqual(i === 0 ? 0 : gaps[i - 1]![1]);
            expect(to).toBeGreaterThan(from);
            expect(to).toBeLessThanOrEqual(1);
          });
        }
      }),
    );
  });

  it.each([
    [2, 4],
    [3, 3],
    [4, 2],
    [6, 2],
  ])("leave no gaps in a tidy tree of %i branches, %i deep", (branches, depth) => {
    const layer = tidyTree(branches, depth);

    expect(gapped(layer)).toBe(0);
  });

  it("leave at most 30 in 100 lines under a card, on average, in loose layers of 50 cards and 100 connections", () => {
    const counts = SEEDS.map((seed) => gapped(randomLayer(seed, LOOSE)));
    const mean = counts.reduce((sum, count) => sum + count, 0) / SEEDS.length;

    expect(mean, `lines with a gap in each layer: ${counts.join(", ")}`).toBeLessThanOrEqual(30);
  });

  it.each([
    ["loose", LOOSE],
    ["tight", TIGHT],
  ])("pass under fewer cards than straight lines would in %s layers", (_, spacing) => {
    let [routed, straight] = [0, 0];
    for (const seed of SEEDS) {
      const layer = randomLayer(seed, spacing);
      routed += gapped(layer);
      straight += gappedIfStraight(layer);
    }

    expect(routed, `${routed} routed, ${straight} straight`).toBeLessThan(straight);
  });
});

describe("the router", SLOW, () => {
  const cards = () => new Map([["a", card(0, 0)], ["b", card(640, 0)], ["c", card(0, 1000)], ["d", card(640, 1000)], ["in", card(320, 16)]]);
  const lines = [line("1", "a", "b"), line("2", "c", "d")];

  it("gives the same answer while nothing changes, and keeps the route of a line nothing came near", () => {
    const router = new Router();
    const first = router.update(lines, cards(), ALL);

    expect(router.update(lines, cards(), ALL)).toBe(first);

    const moved = cards().set("in", card(320, 1016));
    const after = router.update(lines, moved, ALL);
    expect(after.get("1")).toEqual({ bend: 0, gaps: [] });
    expect(after.get("2")!.bend).not.toBe(0);
    expect(after).not.toBe(first);
    expect(router.update(lines, moved.set("a", card(0, 0)), ALL)).toBe(after);
  });

  it("after cards have moved, comes to what working it all out anew would", async () => {
    const place = fc.tuple(fc.integer({ min: 0, max: 1800 }), fc.integer({ min: 0, max: 1200 }));
    await fc.assert(
      fc.property(anyLayer, fc.array(fc.tuple(fc.nat(13), place), { maxLength: 8 }), (layer, moves) => {
        const router = new Router();
        let cards = layer.cards;
        router.update(layer.lines, cards, ALL);
        for (const [which, [x, y]] of moves) {
          cards = new Map(cards).set(`c${which % cards.size}`, card(x, y));
          const after = router.update(layer.lines, cards, ALL);
          const anew = new Router().update(layer.lines, cards, ALL);
          expect([...after].sort()).toEqual([...anew].sort());
        }
      }),
      { numRuns: 500 },
    );
  });

  it("gives, however it is panned about, the routes of working all out at once", async () => {
    const view = fc.record({
      x: fc.integer({ min: -600, max: 1600 }),
      y: fc.integer({ min: -600, max: 1200 }),
      width: fc.integer({ min: 1, max: 1200 }),
      height: fc.integer({ min: 1, max: 900 }),
    });
    await fc.assert(
      fc.property(anyLayer, fc.array(view, { maxLength: 8 }), ({ lines, cards }, views) => {
        const whole = routeLines(lines, cards);
        const router = new Router();
        for (const each of views) {
          for (const [id, route] of router.update(lines, cards, each)) expect(route).toEqual(whole.get(id));
        }
        expect([...router.update(lines, cards, ALL)].sort()).toEqual([...whole].sort());
      }),
      { numRuns: 300 },
    );
  });

  it("says whether there is anything left to work out in view", () => {
    const router = new Router();
    const near = { x: 0, y: -100, width: 100, height: 100 };
    const far = { x: 0, y: 1000, width: 100, height: 100 };
    router.update(lines, cards(), near);

    expect([router.wants(near), router.wants(far)]).toEqual([false, true]);
    router.update(lines, cards(), far);
    expect([router.wants(near), router.wants(far), router.wants(ALL)]).toEqual([false, false, false]);
    // A card that comes near a line leaves it to be worked out again.
    router.update(lines, cards().set("in", card(320, 1016)), near);
    expect([router.wants(near), router.wants(far)]).toEqual([false, true]);
  });

  it("works out only the lines in view, and keeps those worked out before", () => {
    const router = new Router();

    const near = router.update(lines, cards(), { x: 0, y: -100, width: 100, height: 100 });
    expect([...near.keys()]).toEqual(["1"]);

    const both = router.update(lines, cards(), { x: 0, y: 1000, width: 100, height: 100 });
    expect([...both.keys()].sort()).toEqual(["1", "2"]);
    expect(both.get("1")).toBe(near.get("1"));
  });

  it("leaves the lines of held cards out, and the rest as they were", () => {
    const router = new Router();
    const first = router.update(lines, cards(), ALL);

    const held = router.update(lines, cards(), ALL, new Set(["a"]));

    expect([...held.keys()]).toEqual(["2"]);
    expect(held.get("2")).toBe(first.get("2"));
    expect(router.update(lines, cards(), ALL).get("1")).toEqual(first.get("1"));
  });

  it("after lines have come, gone and changed their cards, comes to what working it all out anew would", async () => {
    const end = fc.nat(13);
    const change = fc.record({ kind: fc.constantFrom("add", "remove", "move"), which: fc.nat(40), source: end, target: end });
    await fc.assert(
      fc.property(anyLayer, fc.array(change, { maxLength: 8 }), (layer, changes) => {
        const router = new Router();
        let { lines } = layer;
        const { cards } = layer;
        router.update(lines, cards, ALL);
        for (const [i, { kind, which, source, target }] of changes.entries()) {
          const [sourceId, targetId] = [`c${source % cards.size}`, `c${target % cards.size}`];
          const at = which % (lines.length || 1);
          if (kind === "add") lines = [...lines, line(`new${i}`, sourceId, targetId)];
          else if (kind === "remove") lines = lines.filter((_, j) => j !== at);
          else lines = lines.map((each, j) => (j === at ? line(each.id, sourceId, targetId) : each));
          const after = router.update(lines, cards, ALL);
          expect([...after].sort()).toEqual([...routeLines(lines, cards)].sort());
        }
      }),
      { numRuns: 500 },
    );
  });

  it("keeps the routes of the other lines when one comes or goes", () => {
    const router = new Router();
    const first = router.update(lines, cards(), ALL);

    const after = router.update([...lines, line("3", "a", "c")], cards(), ALL);

    expect(after.get("1")).toBe(first.get("1"));
    expect(after.get("2")).toBe(first.get("2"));
  });

  it("works all out again when very many cards move at once", () => {
    const at = (dy: number) =>
      new Map([...Array(200).keys()].map((i) => [`c${i}`, card((i % 10) * 320, Math.floor(i / 10) * 128 + (i % 3) * dy)]));
    const many = [...Array(199).keys()].map((i) => line(`l${i}`, `c${i}`, `c${(i * 7 + 13) % 200}`));
    const router = new Router();
    router.update(many, at(0), ALL);

    const after = router.update(many, at(24), ALL);

    expect([...after].sort()).toEqual([...routeLines(many, at(24))].sort());
  });

  it("tells apart a line that has moved to other cards", () => {
    const router = new Router();
    router.update(lines, cards(), ALL);

    const after = router.update([line("1", "c", "d"), lines[1]!], cards().set("in", card(320, 1016)), ALL);

    expect(after.get("1")!.bend).not.toBe(0);
  });
});

// Cards stand on a grid of 8 px, so curves end on a box's side, pass through its corner and touch it far more often
// than by chance.
describe("whether a curve comes near a card", () => {
  const BOX = { x: 72, y: 24, width: 184, height: 64 };
  const BY = 12;
  const around = (by: number) => ({ x: BOX.x - by, y: BOX.y - by, width: BOX.width + by * 2, height: BOX.height + by * 2 });

  /** By walking along it: whether any of the curve is inside the box. */
  const walked = (box: Rect, [a, b, c]: [Point, Point, Point]) => {
    for (let i = 0; i <= 4000; i++) {
      const t = i / 4000;
      const x = (1 - t) ** 2 * a.x + 2 * t * (1 - t) * b.x + t ** 2 * c.x;
      const y = (1 - t) ** 2 * a.y + 2 * t * (1 - t) * b.y + t ** 2 * c.y;
      if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) return true;
    }
    return false;
  };
  const check = (curve: [Point, Point, Point]) => {
    // A graze by less than half a px may go either way: walking along the curve steps over some.
    const surely = walked(around(BY - 0.5), curve);
    const maybe = walked(around(BY + 0.5), curve);
    for (const found of [hits(BOX, BY, ...curve), inside(around(BY), ...curve).length > 0]) {
      if (surely) expect(found).toBe(true);
      if (!maybe) expect(found).toBe(false);
    }
  };

  it("sees a curve that comes in through a corner and ends inside", () => {
    check([{ x: -60, y: 140 }, { x: 36, y: 108 }, { x: 132, y: 76 }]);
  });

  it("sees a curve that runs through the box and touches a side on the way", () => {
    // Its lowest point is right on the bottom of the box, halfway between where it comes in and goes out.
    check([{ x: 220, y: -28 }, { x: 52, y: 260 }, { x: 196, y: -100 }]);
  });

  it("agrees with walking along the curve, on a grid", async () => {
    const at = fc.record({ x: fc.integer({ min: -20, max: 50 }), y: fc.integer({ min: -20, max: 30 }) }).map(({ x, y }) => ({ x: x * 8, y: y * 8 }));
    await fc.assert(
      fc.property(at, at, at, (a, b, c) => check([a, b, c])),
      { numRuns: 5000 },
    );
  });
});
