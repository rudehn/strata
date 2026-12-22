import { describe, expect, it } from "vitest";
import { edgePath } from "./edgePaths.ts";
import type { Rect } from "./edgePaths.ts";
import { LABEL_HEIGHT, Labeller, placeLabels } from "./labels.ts";
import type { Label, Named } from "./labels.ts";

const rect = (x: number, y: number): Rect => ({ x, y, width: 184, height: 64 });

const named = (id: string, sourceId: string, targetId: string, name: string, offset = 0): Named => ({
  id,
  sourceId,
  targetId,
  name,
  offset,
});

const ALL: Rect = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };

const boxOf = ({ x, y, width, lines }: Label): Rect => ({
  x: x - width / 2,
  y: y - (LABEL_HEIGHT * lines) / 2,
  width,
  height: LABEL_HEIGHT * lines,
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
    const labeller = new Labeller();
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
    const labeller = new Labeller();
    const before = labeller.update(nodes(), edges, VIEW);

    const after = labeller.update(moved(nodes(), "b", 600, 40), edges, VIEW);

    expect(after.get("2")).toBe(before.get("2"));
    expect(after.get("1")).not.toEqual(before.get("1"));
  });

  it("moves a name out from under a node that lands on it", () => {
    const labeller = new Labeller();
    const all = nodes().set("e", rect(2000, 2000));
    const label = labeller.update(all, edges, VIEW).get("1")!;

    // Onto the name, from above the line.
    const after = moved(all, "e", label.x - 92, label.y - 64);
    const labels = new Map(labeller.update(after, edges, VIEW));

    expect(clashes(after, labels)).toEqual([]);
    expect(labels.get("1")).not.toEqual(label);
  });

  it("keeps a name where it is while that still covers nothing, so it does not jump", () => {
    const labeller = new Labeller();
    // Pushed along its line by a card, which then goes.
    const blocked = nodes().set("e", rect(250, 0));
    const pushed = labeller.update(blocked, edges, VIEW).get("1")!;
    expect(pushed).not.toEqual(placeLabels(nodes(), edges).get("1"));

    const freed = labeller.update(moved(blocked, "e", 2000, 2000), edges, VIEW);

    expect(freed.get("1")).toEqual(pushed);
  });

  it("places names as their lines come into view, and none where nothing can be read", () => {
    const labeller = new Labeller();
    const top = { x: -100, y: -100, width: 900, height: 300 };

    expect([...labeller.update(nodes(), edges, top).keys()]).toEqual(["1"]);
    expect(labeller.update(nodes(), edges, null).size).toBe(0);
    expect([...labeller.update(nodes(), edges, VIEW).keys()].sort()).toEqual(["1", "2"]);
  });

  it("places a new edge's name and forgets one that has gone", () => {
    const labeller = new Labeller();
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
    const labeller = new Labeller();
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
    const labeller = new Labeller();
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
    const labeller = new Labeller();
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
