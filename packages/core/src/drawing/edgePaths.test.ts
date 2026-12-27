import { describe, expect, it } from "vitest";
import type { Rect } from "../geometry.ts";
import type { EdgePattern } from "../schema.ts";
import { edgePath, fanOut } from "./edgePaths.ts";

// The patterns lines are drawn with, as the canvas has them.
const DASHES: Record<EdgePattern, readonly number[]> = {
  solid: [],
  dashed: [7, 4],
  dotted: [1.5, 4],
  "dash-dot": [10, 3, 2, 3],
  "long-dashed": [14, 4],
};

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

type Line = ReturnType<typeof edgePath>;

/** The parts of path data, each the numbers written for it. */
const subpaths = (d: string) => d.split("M").slice(1).map(numbers);

/** How far along the line the point written here is, found on the line itself. */
function farOf(line: Line): (x: number, y: number) => number {
  const STEPS = 4000;
  const points = Array.from({ length: STEPS + 1 }, (_, i) => line.at(i / STEPS));
  const along = [0];
  for (let i = 1; i <= STEPS; i++) along.push(along[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  return (x, y) => {
    let best = 0;
    for (let i = 1; i <= STEPS; i++) {
      if (Math.hypot(points[i]!.x - x, points[i]!.y - y) < Math.hypot(points[best]!.x - x, points[best]!.y - y)) best = i;
    }
    return along[best]!;
  };
}

/** The stretches a browser paints of these parts, which starts the dashes anew at each. */
function painted(far: (x: number, y: number) => number, d: string, dashes: readonly number[]): [number, number][] {
  return subpaths(d).flatMap((values) => {
    const [from, to] = [far(values[0]!, values[1]!), far(values.at(-2)!, values.at(-1)!)];
    if (dashes.length === 0) return [[from, to] as [number, number]];
    const inked: [number, number][] = [];
    for (let at = from, i = 0; at < to; i = (i + 2) % dashes.length) {
      inked.push([at, Math.min(at + dashes[i]!, to)]);
      at += dashes[i]! + dashes[i + 1]!;
    }
    return inked;
  });
}

/** Whether each half pixel of the line is painted. Not the last one, which the arrowhead covers. */
function inkOf(stretches: [number, number][], length: number): string {
  let ink = "";
  for (let at = 0.25; at < length - 1; at += 0.5) ink += stretches.some(([a, b]) => at > a && at < b) ? "#" : ".";
  return ink;
}

const differences = (a: string, b: string) => [...a].filter((mark, i) => mark !== b[i]).length;

// Not a speed limit: these walk many lines point by point, which takes several times as long on a busy machine.
const SLOW = { timeout: 30_000 };

describe("a line left out in places", SLOW, () => {
  // Level, from 184 to 638: 454 long.
  const line = () => edgePath(rect(0, 0), rect(640, 0), 0);
  const spans = (d: string) => subpaths(d).map((values) => [values[0]! - 184, values.at(-2)! - 184]);
  const near = (all: number[][]) => all.map((pair) => pair.map((value) => expect.closeTo(value, 1) as number));

  it("is the whole of it when nothing is", () => {
    expect(line().drawn([])).toBe(line().path);
    expect(line().drawn([], DASHES.dashed)).toBe(line().path);
  });

  it("starts anew after each gap", () => {
    expect(spans(line().drawn([[0.25, 0.5], [0.75, 0.8]]))).toEqual(
      near([[0, 0.25 * 454], [0.5 * 454, 0.75 * 454], [0.8 * 454, 454]]),
    );
  });

  it("always begins with the first 8 px, and ends with the last 8 px for the arrowhead", () => {
    expect(spans(line().drawn([[0, 0.5]]))).toEqual(near([[0, 8], [227, 454]]));
    expect(spans(line().drawn([[0.5, 1]]))).toEqual(near([[0, 227], [446, 454]]));
    expect(spans(line().drawn([[0, 1]]))).toEqual(near([[0, 8], [446, 454]]));
  });

  it("is one part where it is no longer than its two ends", () => {
    const short = edgePath(rect(0, 0), rect(194, 0), 0);

    expect(short.drawn([[0, 1]], DASHES.dotted)).toBe(short.path);
  });

  const lines: [string, () => Line][] = [
    ["a straight line", line],
    ["a curve", () => edgePath(rect(0, 0), rect(640, 320), 0, false, 90)],
    ["a strong curve", () => edgePath(rect(0, 0), rect(640, 0), 0, false, 200)],
    ["a loop", () => edgePath(rect(0, 100), rect(0, 100), 0, true)],
  ];
  const patterns = Object.entries(DASHES).filter(([, dashes]) => dashes.length > 0);

  it.each(lines)("is drawn in parts of the same curve, on %s", (_, make) => {
    const whole = make();
    const gaps: [number, number][] = [[0.2, 0.35], [0.55, 0.8]];

    for (const [i, [from, to]] of whole.kept(gaps).entries()) {
      const points = subpaths(whole.drawn(gaps))[i]!;
      for (const [at, t] of [[0, from], [points.length - 2, to]] as const) {
        expect(Math.hypot(points[at]! - whole.at(t).x, points[at + 1]! - whole.at(t).y)).toBeLessThan(0.1);
      }
      // Half way along the part, by its own control points, is half way between its two ends on the whole.
      const [half, there] = [halfOf(points), whole.at((from + to) / 2)];
      expect(Math.hypot(half.x - there.x, half.y - there.y)).toBeLessThan(0.1);
    }
  });

  it.each(lines)("goes on in step past every gap, on %s", (_, make) => {
    const whole = make();
    const far = farOf(whole);
    const values = numbers(whole.path);
    const length = far(values.at(-2)!, values.at(-1)!);
    for (const [name, dashes] of patterns) {
      const all = painted(far, whole.path, dashes);
      // A gap that ends at each px or so of the line: in a dash, in a space, and so near the end that no period fits.
      for (let end = 0.05; end < 1; end += 0.0137) {
        const gaps: [number, number][] = [[Math.max(0, end - 0.2), end]];
        const kept = painted(far, whole.drawn(gaps), []);
        const wanted = inkOf(all, length).split("");
        for (const [i, mark] of inkOf(kept, length).split("").entries()) if (mark === ".") wanted[i] = ".";
        const got = inkOf(painted(far, whole.drawn(gaps, dashes), dashes), length);
        // Where a dash begins or ends may fall on either side of a half pixel.
        expect(differences(got, wanted.join("")), `${name}, gap up to ${end}`).toBeLessThan(length / 40);
      }
    }
  });

  it.each(lines)("ends where the line does, for the arrowhead, and has no part of no length, on %s", (_, make) => {
    const whole = make();
    for (const [name, dashes] of patterns) {
      for (let end = 0.05; end <= 1; end += 0.0137) {
        const parts = subpaths(whole.drawn([[Math.max(0, end - 0.2), end]], dashes));

        expect(parts.at(-1)!.slice(-2), `${name}, ${end}`).toEqual(numbers(whole.path).slice(-2));
        for (const part of parts) expect(Math.hypot(part.at(-2)! - part[0]!, part.at(-1)! - part[1]!)).toBeGreaterThan(0);
      }
    }
  });

  it("ends pointing the way the whole line does, however short its last part is", () => {
    const tilt = ([x1, y1, x2, y2]: number[], [ax, ay, bx, by]: number[]) => {
      const off = Math.atan2(y2! - y1!, x2! - x1!) - Math.atan2(by! - ay!, bx! - ax!);
      return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) * (180 / Math.PI);
    };
    let worst = 0;
    // The gap runs to the last 8 px, and the lines are of every length to a fraction of a px, so that a dash begins
    // anywhere before the end.
    for (let width = 300; width < 340; width += 0.0093) {
      const whole = edgePath(rect(0, 0), rect(width, 171), 0);
      for (const [, dashes] of patterns) {
        const last = subpaths(whole.drawn([[0.2, 1]], dashes)).at(-1)!;
        worst = Math.max(worst, tilt(last.slice(-4), numbers(whole.path)));
      }
    }

    expect(worst).toBeLessThan(2);
  });
});

describe("a line to a card with round ends", () => {
  const round = (x: number, y: number) => ({ ...rect(x, y), round: true });
  /** How far a point is from the card's middle stretch, which is half its height all the way round it. */
  const from = (card: Rect, x: number, y: number) => {
    const half = card.height / 2;
    const along = Math.max(card.x + half, Math.min(card.x + card.width - half, x));
    return Math.hypot(x - along, y - card.y - half);
  };

  it("starts and ends on the round, where a square corner would be", () => {
    // Steep enough to leave by a corner of the box, on either side.
    for (const [a, b] of [
      [round(0, 0), round(300, 120)],
      [round(300, 120), round(0, 0)],
      [round(0, 120), round(300, 0)],
    ] as const) {
      const [startX, startY, endX, endY] = numbers(edgePath(a, b, 0).path) as [number, number, number, number];

      expect(from(a, startX, startY)).toBeCloseTo(32, 1);
      // Short of it by the gap an arrowhead is left, which the slant makes a little less across the round.
      expect(from(b, endX, endY)).toBeGreaterThan(32.5);
      expect(from(b, endX, endY)).toBeLessThanOrEqual(34.01);
    }
  });

  it("meets the flat of the top and bottom where a square card would", () => {
    const [rounded, square] = [edgePath(round(0, 0), round(40, 300), 0), edgePath(rect(0, 0), rect(40, 300), 0)];

    expect(rounded.path).toBe(square.path);
  });
});
