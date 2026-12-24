import { describe, expect, it } from "vitest";
import { edgePath, fanOut } from "./edgePaths.ts";
import type { Rect } from "./edgePaths.ts";

const rect = (x: number, y: number): Rect => ({ x, y, width: 184, height: 64 });

const numbers = (path: string) => (path.match(/-?[\d.]+(e-?\d+)?|NaN|Infinity/g) ?? []).map(Number);

const edge = (id: string, sourceId: string, targetId: string) => ({ id, sourceId, targetId });

describe("edge paths", () => {
  it("run straight from border to border between two nodes", () => {
    const { path, labelX, labelY } = edgePath(rect(0, 0), rect(400, 0), 0);
    const [startX, startY, endX, endY] = numbers(path);

    expect([startX, startY]).toEqual([184, 32]);
    expect(endX).toBeLessThanOrEqual(400);
    expect(endX).toBeGreaterThan(395);
    expect(endY).toBe(32);
    expect([labelX, labelY]).toEqual([expect.closeTo(292, -1), 32]);
  });

  it("give three parallel edges their own paths and label places, whichever way each runs", () => {
    const edges = [edge("1", "a", "b"), edge("2", "b", "a"), edge("3", "a", "b")];
    const offsets = fanOut(edges);
    const nodes = { a: rect(0, 0), b: rect(400, 0) };

    const drawn = edges.map(({ id, sourceId, targetId }) =>
      edgePath(nodes[sourceId as "a" | "b"], nodes[targetId as "a" | "b"], offsets.get(id)!),
    );

    expect(new Set(drawn.map(({ path }) => path)).size).toBe(3);
    const labels = drawn.map(({ labelY }) => labelY).sort((a, b) => a - b);
    expect(labels[1]! - labels[0]!).toBeGreaterThanOrEqual(20);
    expect(labels[2]! - labels[1]!).toBeGreaterThanOrEqual(20);
  });

  it("leave a lone edge straight, and count edges between other nodes apart", () => {
    const offsets = fanOut([edge("1", "a", "b"), edge("2", "a", "c")]);

    expect([...offsets.values()]).toEqual([0, 0]);
  });

  it("draw a self-edge as a loop with room of its own outside the node", () => {
    const node = rect(100, 100);
    const [first, second] = [0, 1].map((index) => edgePath(node, node, index, true));
    const xs = numbers(first!.path).filter((_, at) => at % 2 === 0);
    const ys = numbers(first!.path).filter((_, at) => at % 2 === 1);

    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(20);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(node.x);
    expect(Math.min(...ys)).toBeLessThan(node.y - 20);
    expect(first!.labelY).toBeLessThan(node.y);
    expect(second!.path).not.toBe(first!.path);
    expect(second!.labelY).toBeLessThan(first!.labelY - 12);
  });

  it("keep parallel edges and loops in their places whatever order they are read in", () => {
    const edges = [edge("1", "a", "b"), edge("2", "b", "a"), edge("3", "a", "b"), edge("4", "a", "a"), edge("5", "a", "a")];
    const sorted = [...fanOut(edges)].sort();

    for (const shuffled of [edges.toReversed(), [edges[2]!, edges[4]!, edges[0]!, edges[3]!, edges[1]!]]) {
      expect([...fanOut(shuffled)].sort()).toEqual(sorted);
    }
  });

  it("number each self-edge of a node in turn", () => {
    expect([...fanOut([edge("1", "a", "a"), edge("2", "a", "a")]).values()]).toEqual([0, 1]);
  });

  it.each([
    ["on one another", rect(0, 0), rect(0, 0)],
    ["overlapping", rect(0, 0), rect(20, 10)],
    ["touching", rect(0, 0), rect(184, 0)],
  ])("give finite numbers for nodes %s", (_, source, target) => {
    for (const offset of [-1, 0, 1]) {
      const { path, labelX, labelY } = edgePath(source, target, offset);
      expect([...numbers(path), labelX, labelY].every(Number.isFinite)).toBe(true);
    }
  });
});

/** The point half way, by its parameter, of the curve written as these numbers: two, three or four points. */
function halfOf(values: number[]): { x: number; y: number } {
  let points = Array.from({ length: values.length / 2 }, (_, i) => ({ x: values[i * 2]!, y: values[i * 2 + 1]! }));
  while (points.length > 1) points = points.slice(1).map((b, i) => ({ x: (points[i]!.x + b.x) / 2, y: (points[i]!.y + b.y) / 2 }));
  return points[0]!;
}

describe("the pieces of a line", () => {
  // Level, from 184 to 638: 454 long.
  const line = () => edgePath(rect(0, 0), rect(640, 0), 0);
  const spans = (gaps: [number, number][]) => line().pieces(gaps).map(({ from, to }) => [from * 454, to * 454]);
  const near = (all: number[][]) => all.map((pair) => pair.map((value) => expect.closeTo(value, 1) as number));

  it("are the whole of it when nothing is left out", () => {
    expect(line().pieces([])).toEqual([{ path: line().path, offset: 0, from: 0, to: 1 }]);
  });

  it("start as far along the line as they are, so that dashes go on evenly", () => {
    const pieces = line().pieces([
      [0.25, 0.5],
      [0.75, 0.8],
    ]);

    expect(pieces.map(({ offset }) => offset)).toEqual([0, 0.5 * 454, 0.8 * 454].map((value) => expect.closeTo(value, 1) as number));
    expect(pieces.map(({ path }) => numbers(path)[0])).toEqual(
      [0, 0.5, 0.8].map((t) => expect.closeTo(184 + t * 454, 1) as number),
    );
  });

  it("measure along a curve, not across it", () => {
    const curved = edgePath(rect(0, 0), rect(640, 0), 0, false, 150);
    const [, after] = curved.pieces([[0.4, 0.6]]);
    let length = 0;
    for (let i = 1; i <= 600; i++) {
      const [a, b] = [curved.at(((i - 1) / 600) * 0.6), curved.at((i / 600) * 0.6)];
      length += Math.hypot(b.x - a.x, b.y - a.y);
    }

    expect(Math.abs(after!.offset - length)).toBeLessThan(0.5);
  });

  it("always begin with the first 8 px, though the gap reaches back to the start", () => {
    expect(spans([[0, 0.5]])).toEqual(near([[0, 8], [227, 454]]));
  });

  it("always end with the last 8 px, for the arrowhead to sit on", () => {
    expect(spans([[0.5, 1]])).toEqual(near([[0, 227], [446, 454]]));
    expect(spans([[0, 1]])).toEqual(near([[0, 8], [446, 454]]));
  });

  it("are one where the line is no longer than its two ends", () => {
    const short = edgePath(rect(0, 0), rect(194, 0), 0);

    expect(short.pieces([[0, 1]])).toEqual([{ path: short.path, offset: 0, from: 0, to: 1 }]);
  });

  it("are drawn as one path, which starts anew after each gap", () => {
    const curved = edgePath(rect(0, 0), rect(640, 0), 0, false, 150);
    const gaps: [number, number][] = [
      [0.2, 0.3],
      [0.6, 0.7],
    ];

    expect(curved.drawn(gaps)).toBe(curved.pieces(gaps).map(({ path }) => path).join(" "));
    expect(curved.drawn([])).toBe(curved.path);
  });

  it.each([
    ["a straight line", () => line()],
    ["a curve", () => edgePath(rect(0, 0), rect(640, 320), 0, false, 90)],
    ["a loop", () => edgePath(rect(0, 100), rect(0, 100), 0, true)],
  ])("of %s lie on it, from where they start to where they end", (_, make) => {
    const whole = make();

    for (const { path, from, to } of whole.pieces([[0.2, 0.35], [0.55, 0.8]])) {
      const points = numbers(path);
      for (const [i, t] of [[0, from], [points.length - 2, to]] as const) {
        expect(Math.hypot(points[i]! - whole.at(t).x, points[i + 1]! - whole.at(t).y)).toBeLessThan(0.1);
      }
      // Half way along the part, by its own control points, is half way between its two ends on the whole.
      const half = halfOf(points);
      const there = whole.at((from + to) / 2);
      expect(Math.hypot(half.x - there.x, half.y - there.y)).toBeLessThan(0.1);
    }
  });

  it("of a loop are parts of the same curve", () => {
    const loop = edgePath(rect(0, 100), rect(0, 100), 0, true);
    const [first, second] = loop.pieces([[0.4, 0.6]]);

    expect(numbers(first!.path).slice(0, 2)).toEqual(numbers(loop.path).slice(0, 2));
    expect(numbers(second!.path).slice(-2)).toEqual(numbers(loop.path).slice(-2));
    expect(numbers(first!.path).slice(-2)).toEqual([expect.closeTo(loop.at(0.4).x, 1), expect.closeTo(loop.at(0.4).y, 1)]);
    expect(second!.offset).toBeGreaterThan(30);
  });
});
