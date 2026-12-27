import type { Rect } from "../geometry.ts";
import { describe, expect, it } from "vitest";
import { edgePath } from "./edgePaths.ts";
import { LABEL_HEIGHT, Labeller, placeLabels as placed, TWO_ROWS } from "./labels.ts";
import type { Label, Named } from "./labels.ts";
import { routeLines } from "./routes.ts";

// A generous guess, as nothing here can measure a font.
const measure = (text: string) => text.length * 6.6;
const placeLabels = (nodes: ReadonlyMap<string, Rect>, edges: readonly Named[]) => placed(nodes, edges, measure);

const rect = (x: number, y: number): Rect => ({ x, y, width: 184, height: 64 });

const named = (id: string, sourceId: string, targetId: string, name: string, offset = 0): Named => ({
  id,
  sourceId,
  targetId,
  name,
  ends: "",
  named: true,
  small: false,
  offset,
});

const typed = (id: string, sourceId: string, targetId: string, type: string): Named => ({
  ...named(id, sourceId, targetId, type),
  named: false,
});

const ALL: Rect = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };

const heightOf = ({ lines, ends }: Label) => (ends ? TWO_ROWS : LABEL_HEIGHT * lines);
const boxOf = (label: Label): Rect => ({
  x: label.x - label.width / 2,
  y: label.y - heightOf(label) / 2,
  width: label.width,
  height: heightOf(label),
});
const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Every pair of boxes, and of a box and a card, that are on top of one another. */
function clashes(nodes: Map<string, Rect>, labels: Map<string, Label>): string[] {
  const boxes = [...labels].filter(([, { width }]) => width > 0).map(([id, label]) => [id, boxOf(label)] as const);
  return boxes.flatMap(([id, box], index) => [
    ...boxes.slice(index + 1).flatMap(([other, its]) => (overlap(box, its) ? [`${id} and ${other}`] : [])),
    ...[...nodes].flatMap(([node, its]) => (overlap(box, its) ? [`${id} and node ${node}`] : [])),
  ]);
}

describe("edge names", () => {
  it("move along their lines so as not to be on top of one another where edges cross", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(500, 300)],
      ["c", rect(500, 0)],
      ["d", rect(0, 300)],
    ]);

    const labels = placeLabels(nodes, [named("1", "a", "b", "publishes"), named("2", "c", "d", "subscribes")]);

    expect(clashes(nodes, labels)).toEqual([]);
  });

  it("are no wider than the gap between their nodes", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(272, 0)],
    ]);

    const label = placeLabels(nodes, [named("1", "a", "b", "browses the whole catalogue of things on sale")]).get("1")!;

    expect(label.width).toBeGreaterThan(40);
    expect(label.width).toBeLessThanOrEqual(88);
    expect(clashes(nodes, new Map([["1", label]]))).toEqual([]);
  });

  it("go above or below a short level line rather than be cut short on it", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(272, 0)],
    ]);

    const label = placeLabels(nodes, [named("1", "a", "b", "places it")]).get("1")!;

    // All of it, though the line would have room for less, and not across the line.
    expect(label.width).toBeGreaterThanOrEqual(9 * 6.6 + 12);
    expect(Math.abs(label.y - 32)).toBeGreaterThanOrEqual(LABEL_HEIGHT / 2);
  });

  it("are left to the tooltip where there is no room for even a few letters", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(200, 0)],
    ]);

    expect(placeLabels(nodes, [named("1", "a", "b", "calls")]).get("1")!.width).toBe(0);
  });

  it("stand above a loop rather than across it, one above the other", () => {
    const nodes = new Map([["a", rect(0, 200)]]);

    const labels = placeLabels(nodes, [named("1", "a", "a", "retries", 0), named("2", "a", "a", "expires", 1)]);

    for (const { y } of labels.values()) {
      // Clear of the crown of the outer loop, which stands 48 above the node.
      expect(y + LABEL_HEIGHT / 2).toBeLessThanOrEqual(200 - 48);
    }
    expect(clashes(nodes, labels)).toEqual([]);
  });

  it("are placed the same whatever order the edges are read in", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(500, 0)],
    ]);
    const edges = [named("1", "a", "b", "reads"), named("2", "a", "b", "writes"), named("3", "b", "a", "notifies")];

    expect([...placeLabels(nodes, edges.toReversed())].sort()).toEqual([...placeLabels(nodes, edges)].sort());
  });
});

describe("a name beside its line", () => {
  it("keeps off other lines, so as not to be read as theirs", () => {
    // Loops push the name of the upright edge to its right, where another edge passes.
    const nodes = new Map([
      ["low", rect(0, 176)],
      ["high", rect(0, 0)],
      ["from", rect(-200, 200)],
      ["to", rect(420, 0)],
    ]);
    const edges = [
      named("1", "low", "high", "looks up prices"),
      named("2", "low", "low", "retries", 0),
      named("3", "low", "low", "expires stale carts", 1),
      named("4", "from", "to", ""),
    ];

    const label = placeLabels(nodes, edges).get("1")!;

    const { at } = edgePath(nodes.get("from")!, nodes.get("to")!, 0);
    const box = boxOf(label);
    const on = Array.from({ length: 201 }, (_, i) => at(i / 200)).filter(
      ({ x, y }) => x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height,
    );
    // It is beside its own line, not on it.
    expect(box.x).toBeGreaterThan(92);
    expect(on).toEqual([]);
  });
});

describe("a loop's name", () => {
  it("moves along the top of its node rather than be crossed by another line", () => {
    const nodes = new Map([
      ["a", rect(0, 200)],
      // A line straight down through the left of where the name would be.
      ["high", rect(-72, -100)],
      ["low", rect(-72, 400)],
    ]);
    const edges = [named("1", "a", "a", "retries later"), named("2", "high", "low", "")];

    const label = placeLabels(nodes, edges).get("1")!;

    const { at } = edgePath(nodes.get("high")!, nodes.get("low")!, 0);
    const box = boxOf(label);
    const crossed = (of: Rect) =>
      Array.from({ length: 401 }, (_, i) => at(i / 400)).some(
        ({ x, y }) => x > of.x && x < of.x + of.width && y > of.y && y < of.y + of.height,
      );
    // Without the line it would be above the middle of the loop, where the line passes.
    const usual = boxOf(placeLabels(nodes, [edges[0]!]).get("1")!);
    expect(crossed(usual)).toBe(true);
    expect(crossed(box)).toBe(false);
  });
});

describe("a loop's name, after a change", () => {
  it("moves aside when a line is dragged across it", () => {
    const labeller = new Labeller(measure);
    const loop = named("1", "a", "a", "retries later");
    const edges = [loop, named("2", "high", "low", "")];
    const at = (x: number) =>
      new Map([
        ["a", rect(0, 200)],
        ["high", rect(x, -100)],
        ["low", rect(x, 400)],
      ]);
    const away = labeller.update(at(600), edges, ALL).get("1")!;

    const across = labeller.update(at(-72), edges, ALL).get("1")!;

    expect(across).toEqual(placeLabels(at(-72), edges).get("1"));
    expect(across.x).toBeGreaterThan(away.x);
  });
});

describe("after a change", () => {
  const VIEW = { x: -5000, y: -5000, width: 10_000, height: 10_000 };
  // Two rows of pairs, far apart.
  const nodes = () =>
    new Map([
      ["a", rect(0, 0)],
      ["b", rect(500, 0)],
      ["c", rect(0, 1000)],
      ["d", rect(500, 1000)],
    ]);
  const edges = [named("1", "a", "b", "reads"), named("2", "c", "d", "writes")];
  const moved = (at: Map<string, Rect>, id: string, x: number, y: number) => new Map(at).set(id, rect(x, y));

  it("only the names near it are placed again", () => {
    const labeller = new Labeller(measure);
    const before = labeller.update(nodes(), edges, VIEW);

    const after = labeller.update(moved(nodes(), "b", 600, 40), edges, VIEW);

    expect(after.get("2")).toBe(before.get("2"));
    expect(after.get("1")).not.toEqual(before.get("1"));
  });

  it("moves a name out from under a node that lands on it", () => {
    const labeller = new Labeller(measure);
    const all = nodes().set("e", rect(2000, 2000));
    const label = labeller.update(all, edges, VIEW).get("1")!;

    // Onto the name, from above the line.
    const after = moved(all, "e", label.x - 92, label.y - 64);
    const labels = new Map(labeller.update(after, edges, VIEW));

    expect(clashes(after, labels)).toEqual([]);
    expect(labels.get("1")).not.toEqual(label);
  });

  it("keeps a name where it is while that still covers nothing, so it does not jump", () => {
    const labeller = new Labeller(measure);
    // Pushed along its line by a card, which then goes.
    const blocked = nodes().set("e", rect(250, 0));
    const pushed = labeller.update(blocked, edges, VIEW).get("1")!;
    expect(pushed).not.toEqual(placeLabels(nodes(), edges).get("1"));

    const freed = labeller.update(moved(blocked, "e", 2000, 2000), edges, VIEW);

    expect(freed.get("1")).toEqual(pushed);
  });

  it("places names as their lines come into view, and none where nothing can be read", () => {
    const labeller = new Labeller(measure);
    const top = { x: -100, y: -100, width: 900, height: 300 };

    expect([...labeller.update(nodes(), edges, top).keys()]).toEqual(["1"]);
    expect(labeller.update(nodes(), edges, null).size).toBe(0);
    expect([...labeller.update(nodes(), edges, VIEW).keys()].sort()).toEqual(["1", "2"]);
  });

  it("places a new edge's name and forgets one that has gone", () => {
    const labeller = new Labeller(measure);
    labeller.update(nodes(), edges, VIEW);

    const labels = labeller.update(nodes(), [edges[1]!, named("3", "a", "c", "asks")], VIEW);

    expect([...labels.keys()].sort()).toEqual(["2", "3"]);
  });
});

describe("where there is little room", () => {
  const wide = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
  const covered = (label: Label, nodes: Map<string, Rect>) => clashes(nodes, new Map([["1", label]]));

  it("finds the gap next to an end card when cards hide the rest of the line", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(800, 0)],
      ["between", wide(322, -100, 356, 264)],
    ]);

    const label = placeLabels(nodes, [named("1", "a", "b", "signs in with")]).get("1")!;

    expect(covered(label, nodes)).toEqual([]);
  });

  it("goes a row further out rather than on top of another name", () => {
    // Two lines run through one gap between cards, and the longer name takes two rows on its own.
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(600, 0)],
      ["c", rect(0, 20)],
      ["d", rect(600, 20)],
      ["left", wide(184, -150, 156, 364)],
      ["right", wide(450, -150, 150, 364)],
      // Just under the gap, where the closer place beside the lower line is.
      ["under", wide(340, 60, 110, 14)],
    ]);

    const labels = placeLabels(nodes, [named("1", "a", "b", "charges cards with"), named("2", "c", "d", "writes")]);

    expect(labels.get("1")!.lines).toBe(2);
    expect(overlap(boxOf(labels.get("1")!), boxOf(labels.get("2")!))).toBe(false);
    expect(covered(labels.get("2")!, nodes)).toEqual([]);
  });

  it("uses a second line only where the longest word fits on one", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(264, 0)],
    ]);

    // 80 px of line leaves no room for "publishes" and some for "sends on to".
    const labels = placeLabels(new Map([...nodes, ["c", rect(0, 400)], ["d", rect(264, 400)]]), [
      named("1", "a", "b", "publishesevents to"),
      named("2", "c", "d", "sends it on to them"),
    ]);

    expect(labels.get("1")!.lines).toBe(1);
    expect(labels.get("2")!.lines).toBe(2);
  });

  it("keeps a name where it is for a place that is only a little better", () => {
    const labeller = new Labeller(measure);
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(800, 0)],
      // Over the whole line and both its ends, so that no place is better than any other.
      ["over", wide(0, -200, 984, 464)],
    ]);
    const edges = [named("1", "a", "b", "signs in with")];
    const first = labeller.update(nodes, edges, ALL).get("1")!;

    // A sliver of the line comes clear, not enough for the name.
    const after = labeller.update(new Map([...nodes, ["over", wide(194, -200, 790, 464)]]), edges, ALL).get("1")!;

    expect(after).toEqual(first);
  });

  it("gives the place a renamed or cleared name leaves to one that had to cover something", () => {
    const labeller = new Labeller(measure);
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(600, 0)],
      ["left", wide(184, -150, 156, 364)],
      ["right", wide(450, -150, 150, 364)],
      // Just above and below the gap between them, so that only one name fits there.
      ["above", wide(340, -100, 110, 118)],
      ["below", wide(340, 46, 110, 100)],
    ]);
    const edges = [named("1", "a", "b", "signs in with"), named("2", "a", "b", "signs in with")];
    const before = labeller.update(nodes, edges, ALL);
    const taken = before.get("1")!;
    expect(before.get("2")).not.toEqual(taken);

    const after = labeller.update(nodes, [named("1", "a", "b", ""), edges[1]!], ALL);

    expect(after.get("2")).toEqual(taken);
  });

  it("names the lines of a node again when it leaves and comes back with the same edges", () => {
    const labeller = new Labeller(measure);
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(600, 0)],
    ]);
    const edges = [named("1", "a", "b", "calls")];
    labeller.update(nodes, edges, ALL);
    labeller.update(new Map([["b", nodes.get("b")!]]), edges, ALL);

    expect(labeller.update(nodes, edges, ALL).has("1")).toBe(true);
  });
});

describe("names in a crowded model", () => {
  const cards = 30;
  // From card, to card, name: a small shop's architecture, with the names it would carry.
  const links: [number, number, string][] = [
    [0, 5, "browses"], [0, 6, "signs in with"], [1, 7, "manages stock"], [2, 8, "delivers to"], [5, 10, "calls"],
    [6, 10, "calls"], [7, 10, "administers"], [10, 11, "routes"], [14, 15, "charges cards with"],
    [15, 4, "charges cards"], [11, 25, "reads from"], [14, 26, "writes"], [13, 27, "keeps in"], [12, 28, "queries"],
    [14, 20, "publishes to"], [20, 18, "consumed by"], [20, 23, "consumed by"], [18, 3, "books pickups"],
    [18, 8, "requests picks"], [23, 9, "posts to"], [19, 21, "takes from"], [21, 24, "sends through"],
    [11, 22, "publishes to"], [22, 12, "updates"], [16, 29, "reads"], [17, 29, "reads history"], [5, 16, "shows"],
    [5, 17, "asks"], [14, 19, "notifies"], [13, 14, "checks out"], [8, 11, "updates stock"],
  ];
  const edges = links.map(([from, to, name], index) => named(String(index), `${from}`, `${to}`, name));

  it("are seldom on top of one another, however its cards are arranged", () => {
    // The same arrangements every run.
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const order = Array.from({ length: cards }, (_, i) => i);
    const found: string[] = [];
    for (let run = 0; run < 300; run++) {
      for (let i = cards - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
      const nodes = new Map(
        order.map((card, i) => [`${card}`, rect((i % 5) * 260 + (Math.floor(i / 5) % 2) * 20, Math.floor(i / 5) * 150)]),
      );
      const onNames = clashes(new Map(), placeLabels(nodes, edges));
      found.push(...onNames.map((pair) => `arrangement ${run}: ${pair}`));
    }
    // One is left: two short lines leave one card nearly together, and their names share a sliver of their padding.
    // With the places and costs as they were before a name could go a row further out, there were 19.
    expect(found.length, found.join("\n")).toBeLessThanOrEqual(1);
  });
});

describe("a second row, for where a line really ends", () => {
  const deep = (name: string, ends: string): Named => ({ ...named("1", "a", "b", name), ends });
  const pair = (gap: number) =>
    new Map([
      ["a", rect(0, 0)],
      ["b", rect(184 + gap, 0)],
    ]);
  const place = (gap: number, edge: Named) => {
    const label = placeLabels(pair(gap), [edge]).get("1")!;
    expect(clashes(pair(gap), new Map([["1", label]]))).toEqual([]);
    return label;
  };

  it("is under the first where there is room, and as wide as the longer of the two", () => {
    const label = place(400, deep("uplink", "to Rack server 12"));

    expect(label).toMatchObject({ ends: true, lines: 1 });
    expect(label.width).toBeGreaterThan(place(400, deep("uplink", "")).width);
    expect(TWO_ROWS).toBe(31);
  });

  it("goes before anything of the first is cut", () => {
    const label = place(106, deep("uplink", "to Rack server 12"));

    expect(label).toMatchObject({ ends: false, width: place(106, deep("uplink", "")).width });
  });

  it("comes back when there is room again", () => {
    const labeller = new Labeller(measure);
    const edges = [deep("uplink", "to Rack server 12")];
    expect(labeller.update(pair(106), edges, ALL).get("1")!.ends).toBe(false);

    expect(labeller.update(pair(400), edges, ALL).get("1")!.ends).toBe(true);
  });

  it("is all there is where a line says nothing else, in its smaller text", () => {
    const small = { ...named("1", "a", "b", "to Rack server 12"), named: false, small: true };

    expect(place(400, small).width).toBeLessThan(place(400, deep("to Rack server 12", "")).width);
    // Cut, rather than dropped as a type is.
    expect(place(100, small).width).toBeGreaterThan(0);
  });
});

describe("a name the second row would cut", () => {
  const pair = (gap: number) =>
    new Map([
      ["a", rect(0, 0)],
      ["b", rect(184 + gap, 0)],
    ]);
  const place = (gap: number, edge: Named) => placeLabels(pair(gap), [edge]).get("1")!;
  const deep = (name: string): Named => ({ ...named("1", "a", "b", name), ends: "to Pad" });

  it("is shown whole on two lines instead", () => {
    // Longer than the widest label, so one row of it over the ends would be cut.
    expect(place(250, deep("browses the whole catalogue daily"))).toMatchObject({ ends: false, lines: 2 });
  });

  it("has the second row under it where it would be cut without that too", () => {
    expect(place(250, deep("x".repeat(40)))).toMatchObject({ ends: true, lines: 1 });
  });
});

describe("a name of one or two letters", () => {
  const nodes = new Map([
    ["a", rect(0, 0)],
    ["b", rect(434, 0)],
  ]);

  it.each(["q", "ab"])("has its label: %s", (name) => {
    expect(placeLabels(nodes, [named("1", "a", "b", name)]).get("1")!.width).toBeGreaterThan(0);
    expect(placeLabels(nodes, [typed("1", "a", "b", name)]).get("1")!.width).toBeGreaterThan(0);
  });
});

describe("a line that only names where it ends", () => {
  it("takes one row, as each end is cut on its own", () => {
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(274, 0)],
    ]);
    const small = { ...named("1", "a", "b", "to Rack server 12"), named: false, small: true };

    expect(placeLabels(nodes, [small]).get("1")!.lines).toBe(1);
  });
});

describe("a type that stands in for a name", () => {
  const type = "replication-protocol-stream";
  const pair = (gap: number) =>
    new Map([
      ["a", rect(0, 0)],
      ["b", rect(184 + gap, 0)],
    ]);

  it("is left out rather than cut, as a name is not", () => {
    expect(placeLabels(pair(100), [typed("1", "a", "b", type)]).get("1")!.width).toBe(0);
    expect(placeLabels(pair(100), [named("1", "a", "b", type)]).get("1")!.width).toBeGreaterThan(0);
  });

  it("comes back when there is room again", () => {
    const labeller = new Labeller(measure);
    const edges = [typed("1", "a", "b", type)];
    expect(labeller.update(pair(100), edges, ALL).get("1")!.width).toBe(0);

    expect(labeller.update(pair(400), edges, ALL).get("1")!.width).toBeGreaterThan(0);
  });

  it("gets its place after the names have theirs", () => {
    // Room for one of the two between the cards, and the type's id comes first.
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(600, 0)],
      ["left", { x: 184, y: -150, width: 156, height: 364 }],
      ["right", { x: 450, y: -150, width: 150, height: 364 }],
      ["above", { x: 340, y: -100, width: 110, height: 118 }],
      ["below", { x: 340, y: 46, width: 110, height: 100 }],
    ]);

    const labels = placeLabels(nodes, [typed("1", "a", "b", "signs in with"), named("2", "a", "b", "signs in with")]);

    expect(labels.get("2")!.width).toBeGreaterThan(0);
    expect(labels.get("1")!.width).toBe(0);
  });
});

describe("where a line only says where it ends", () => {
  it("is left unsaid rather than put on a card", () => {
    // One card over all of the line, and well to either side of it.
    const nodes = new Map([
      ["a", rect(0, 0)],
      ["b", rect(600, 0)],
      ["over", { x: 184, y: -200, width: 416, height: 464 }],
    ]);
    const small = { ...named("1", "a", "b", "to Hub"), named: false, small: true };

    expect(placeLabels(nodes, [small]).get("1")!.width).toBe(0);
  });
});

describe("a name on a routed line", () => {
  const lines = (edges: readonly Named[]) => edges.map(({ id, sourceId, targetId }) => ({ id, sourceId, targetId }));

  it("sits on the line as it is bent", () => {
    const nodes = new Map([["a", rect(0, 0)], ["b", rect(640, 0)], ["in", rect(320, 16)]]);
    const edges = [named("1", "a", "b", "reads")];
    const routes = routeLines(lines(edges), nodes);

    const label = new Labeller(measure).update(nodes, edges, ALL, routes).get("1")!;

    const { at } = edgePath(nodes.get("a")!, nodes.get("b")!, 0, false, routes.get("1")!.bend);
    const box = boxOf(label);
    const off = Math.min(...Array.from({ length: 201 }, (_, i) => Math.hypot(at(i / 200).x - label.x, at(i / 200).y - label.y)));
    expect(label.width).toBeGreaterThan(0);
    expect(off).toBeLessThan(box.height);
    expect(clashes(nodes, new Map([["1", label]]))).toEqual([]);
  });

  it("is clear of the gaps of a line that passes under a card", () => {
    // The card is in the middle of the line, where its name would be.
    const nodes = new Map([["a", rect(0, 0)], ["b", rect(640, 0)], ["in", { x: 385, y: -300, width: 40, height: 600 }]]);
    const edges = [named("1", "a", "b", "reads")];
    const routes = routeLines(lines(edges), nodes);

    const label = new Labeller(measure).update(nodes, edges, ALL, routes).get("1")!;

    const path = edgePath(nodes.get("a")!, nodes.get("b")!, 0);
    const [[from, to]] = routes.get("1")!.gaps as [readonly [number, number]];
    const box = boxOf(label);
    expect(label.width).toBeGreaterThan(0);
    expect(box.x + box.width <= path.at(from).x || box.x >= path.at(to).x).toBe(true);
  });

  it("is placed again when the route of its line changes, and left alone when it does not", () => {
    const nodes = new Map([["a", rect(0, 0)], ["b", rect(640, 0)], ["in", rect(320, 16)]]);
    const edges = [named("1", "a", "b", "reads")];
    const labeller = new Labeller(measure);
    const straight = labeller.update(nodes, edges, ALL, new Map());
    const routes = routeLines(lines(edges), nodes);

    const bent = labeller.update(nodes, edges, ALL, routes);

    expect(bent.get("1")).not.toEqual(straight.get("1"));
    expect(labeller.update(nodes, edges, ALL, new Map(routes))).toBe(bent);
  });
});

describe("while no name can be read", () => {
  const nodes = new Map([["a", rect(0, 0)], ["b", rect(640, 0)]]);
  const edges = [named("1", "a", "b", "reads")];

  it("no line is looked at", () => {
    const untouchable = new Proxy(edges, {
      get() {
        throw new Error("The edges were taken.");
      },
    });

    expect(new Labeller(measure).update(nodes, untouchable, null).size).toBe(0);
  });

  it("and the labeller says whether there are names to place in a view", () => {
    const labeller = new Labeller(measure);
    expect(labeller.wants(ALL)).toBe(true);

    labeller.update(nodes, edges, { x: 5000, y: 5000, width: 100, height: 100 });
    expect([labeller.wants({ x: 5000, y: 5000, width: 100, height: 100 }), labeller.wants(ALL)]).toEqual([false, true]);

    labeller.update(nodes, edges, ALL);
    expect(labeller.wants(ALL)).toBe(false);
  });
});
