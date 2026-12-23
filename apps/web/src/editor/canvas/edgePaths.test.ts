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
