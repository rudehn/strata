import { describe, expect, it } from "vitest";
import { edgePath } from "./edgePaths.ts";
import type { Rect } from "./edgePaths.ts";
import { LABEL_HEIGHT, placeLabels } from "./labels.ts";
import type { Label, Named } from "./labels.ts";

const rect = (x: number, y: number): Rect => ({ x, y, width: 184, height: 64 });

const named = (id: string, sourceId: string, targetId: string, name: string, offset = 0): Named => ({
  id,
  sourceId,
  targetId,
  name,
  offset,
});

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
