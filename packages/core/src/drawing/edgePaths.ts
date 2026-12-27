// Where an edge runs between two nodes, and where its name goes.
import type { Point, Rect } from "../geometry.ts";

export interface EdgePath {
  /** For an SVG path's `d`. */
  path: string;
  /** The middle of the line: where its name would go if nothing else were there. */
  labelX: number;
  labelY: number;
  /** A point of the line, from 0 at its start to 1 at its end. */
  at: (t: number) => Point;
  /** Where the arrowhead's point is. */
  end: Point;
  /** Between the two ends, as the crow flies. */
  chord: Point;
  /**
   * The stretches of the line that are drawn when these are to be left out. A line always touches its own two cards, so
   * its first and last 8 px are kept whatever is to be left out.
   */
  kept: (gaps: readonly Span[]) => Span[];
  /**
   * Those stretches as path data.
   *
   * @param dashes The dash array the line is drawn with, if it has a pattern, which is then in step past every gap.
   */
  drawn: (gaps: readonly Span[], dashes?: readonly number[]) => string;
}

/** A card's box. One with round ends has lines meet the round, not the corners it does not have. */
export type Box = Rect & { round?: boolean };

/** A stretch of a line, from 0 at its start to 1 at its end. */
export type Span = readonly [number, number];

// How far apart parallel edges pass their middle: room for two rows of a name each.
export const FAN = 36;
// Left between an arrowhead and the border it points at.
const GAP = 2;
// Always drawn at each end of a line, so that it is seen to touch its own cards: room for an arrowhead.
const ENDS = 8;
const LOOP = 40;
const LOOP_HALF = 16;
const LOOP_STEP = 24;

const centre = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

/**
 * How much of the way (dx, dy) from the middle of a box with round ends is inside it, as a part of that way. Its ends
 * are half circles as wide as it is high.
 */
function roundScale({ width, height }: Rect, dx: number, dy: number): number {
  const radius = height / 2;
  // From the middle to the middle of either half circle.
  const flat = width / 2 - radius;
  const across = radius / Math.abs(dy || 1e-9);
  if (Math.abs(dx) * across <= flat) return across;
  const [along, squared] = [Math.abs(dx) * flat, dx * dx + dy * dy];
  return (along + Math.sqrt(along * along - squared * (flat * flat - radius * radius))) / squared;
}

/** Where the line from the middle of a box to a point leaves it, and `gap` further on. */
function border(box: Box, towards: Point, gap: number): Point {
  const from = centre(box);
  const dx = towards.x - from.x;
  const dy = towards.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return from;
  const inside = box.round
    ? roundScale(box, dx, dy)
    : Math.min(box.width / 2 / Math.abs(dx || 1e-9), box.height / 2 / Math.abs(dy || 1e-9));
  const scale = inside + gap / length;
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

const round = (value: number, per: number) => Math.round(value * per) / per;
// To a hundredth of a px, which is as fine as anything is seen.
const write = ({ x, y }: Point, per = 100) => `${round(x, per)},${round(y, per)}`;
// The parts of a patterned line can be so short that this much rounding would turn them, and an arrowhead with them.
const FINE = 100_000;

/**
 * The quadratic curve of a line between two boxes, its middle pushed this far to one side. A line not pushed is
 * straight, its control point half way.
 */
export function curveOf(source: Box, target: Box, push: number): { start: Point; control: Point; end: Point } {
  const from = centre(source);
  const to = centre(target);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const normal = length === 0 ? { x: 0, y: -1 } : { x: (from.y - to.y) / length, y: (to.x - from.x) / length };
  // Twice the distance wanted at the middle, which is how far a quadratic curve goes towards its control point.
  const control = {
    x: (from.x + to.x) / 2 + normal.x * push * 2,
    y: (from.y + to.y) / 2 + normal.y * push * 2,
  };
  const start = border(source, control, 0);
  const end = border(target, control, GAP);
  if (push !== 0) return { start, control, end };
  return { start, control: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, end };
}

const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The point of a line, given by its two, three or four control points, at t. */
function pointAt(points: readonly Point[], t: number): Point {
  const [a, b, c, d] = points as [Point, Point, Point?, Point?];
  const ab = between(a, b, t);
  if (!c) return ab;
  const bc = between(b, c, t);
  const abc = between(ab, bc, t);
  return d ? between(abc, between(bc, between(c, d, t), t), t) : abc;
}

/** The control points of its stretch from t = f to t = g. */
function stretch(points: readonly Point[], f: number, g: number): Point[] {
  const [a, b, c, d] = points as [Point, Point, Point?, Point?];
  if (!c) return [between(a, b, f), between(a, b, g)];
  const [abf, bcf, abg, bcg] = [between(a, b, f), between(b, c, f), between(a, b, g), between(b, c, g)];
  if (!d) return [between(abf, bcf, f), between(abf, bcf, g), between(abg, bcg, g)];
  const [cdf, cdg] = [between(c, d, f), between(c, d, g)];
  const [ff, ffb, gg, ggb] = [between(abf, bcf, f), between(bcf, cdf, f), between(abg, bcg, g), between(bcg, cdg, g)];
  const [fg, fgb] = [between(abf, bcf, g), between(bcf, cdf, g)];
  return [between(ff, ffb, f), between(ff, ffb, g), between(fg, fgb, g), between(gg, ggb, g)];
}

// What a command of path data is called, by how many points follow it.
const COMMANDS = ["", "L", "Q", "C"];

/**
 * Path data for a curve, or for a straight line when two points are given.
 *
 * @param per How many steps of rounding to a px.
 * @param end Where a part ends the whole line, its last point is written as the whole line's is.
 */
function written(points: readonly Point[], per = 100, end = false): string {
  let path = `M ${write(points[0]!, per)} ${COMMANDS[points.length - 1]}`;
  for (let i = 1; i < points.length; i++) path += ` ${write(points[i]!, end && i === points.length - 1 ? 100 : per)}`;
  return path;
}

// Enough straight steps to measure any curve a layer has to within a small part of a dash.
const STEPS = 64;

/** How far along the line each step of it is. */
function measured(points: readonly Point[]): number[] {
  const along = [0];
  let last = points[0]!;
  for (let step = 1; step <= STEPS; step++) {
    const point = pointAt(points, step / STEPS);
    along.push(along[step - 1]! + Math.hypot(point.x - last.x, point.y - last.y));
    last = point;
  }
  return along;
}

/** How far along a line a point of it is, and the other way round. A straight one needs no measuring. */
function ruler(points: readonly Point[]) {
  if (points.length === 2) {
    const [a, b] = points as [Point, Point];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return { length, lengthAt: (t: number) => length * t, tAt: (far: number) => far / length };
  }
  const along = measured(points);
  return {
    length: along[STEPS]!,
    lengthAt: (t: number) => {
      const step = Math.floor(t * STEPS);
      const [a, b] = [pointAt(points, step / STEPS), pointAt(points, t)];
      return along[step]! + Math.hypot(b.x - a.x, b.y - a.y);
    },
    tAt: (far: number) => {
      const step = along.findIndex((value) => value >= far) - 1;
      return (step + (far - along[step]!) / (along[step + 1]! - along[step]!)) / STEPS;
    },
  };
}

/** The stretches of a line that are kept. */
function kept({ length, tAt }: ReturnType<typeof ruler>, gaps: readonly Span[]): Span[] {
  if (length <= ENDS * 2) return [[0, 1]];
  const [first, final] = [tAt(ENDS), tAt(length - ENDS)];
  const spans: Span[] = [];
  let from = 0;
  for (const [a, b] of gaps) {
    const [start, end] = [Math.max(a, first), Math.min(b, final)];
    if (end <= start) continue;
    if (start > from) spans.push([from, start]);
    from = end;
  }
  spans.push([from, 1]);
  return spans;
}

// Left at the end of a line that stops in a space of its pattern, for the arrowhead to sit on: far too short to see.
const SLIVER = 0.25;

/**
 * The stretch from a to b, which a gap comes before, so drawn that its dashes are those of the whole line. A browser
 * starts them anew at each part of a path. So what is left of the period the stretch begins in is a part for each of its
 * dashes, and the rest one part from where the next period begins.
 */
function inStep(
  points: readonly Point[],
  { lengthAt, tAt }: ReturnType<typeof ruler>,
  [a, b]: Span,
  dashes: readonly number[],
): string {
  const [from, to] = [lengthAt(a), lengthAt(b)];
  const at = (far: number) => (far === from ? a : far === to ? b : tAt(far));
  const parts: string[] = [];
  let reached = from;
  const add = (start: number, stop: number) => {
    // Nothing, or all but nothing, which rounding would make a part of no length. A last part has to be long enough
    // besides to keep its direction with its end point rounded: the sliver below is put in its place.
    if (stop - start < (at(stop) === 1 ? SLIVER : 0.01)) return;
    parts.push(written(stretch(points, at(start), at(stop)), FINE, at(stop) === 1));
    reached = stop;
  };
  const period = dashes.reduce((sum, length) => sum + length, 0);
  let next = Math.floor(from / period) * period;
  for (let i = 0; i < dashes.length; i += 2) {
    add(Math.max(next, from), Math.min(next + dashes[i]!, to));
    next += dashes[i]! + dashes[i + 1]!;
  }
  add(next, to);
  // The arrowhead sits where the path ends.
  if (b === 1 && reached < to) parts.push(written(stretch(points, tAt(to - SLIVER), 1), FINE, true));
  return parts.join(" ");
}

/** @param points The control points of the line's curve: two where it is straight. */
function parts(points: readonly Point[]): Pick<EdgePath, "kept" | "drawn"> {
  return {
    kept: (gaps) => kept(ruler(points), gaps),
    drawn: (gaps, dashes = []) => {
      if (gaps.length === 0) return written(points);
      const along = ruler(points);
      return kept(along, gaps)
        .map((span) =>
          span[0] === 0 || dashes.length === 0
            ? written(stretch(points, ...span))
            : inStep(points, along, span, dashes),
        )
        // A stretch that is all space has nothing to draw.
        .filter(Boolean)
        .join(" ");
    },
  };
}

const reachOf = (index: number) => LOOP + index * LOOP_STEP;

/** How high above its node the loop with this number reaches. */
export const loopHeight = (index: number) => reachOf(index) * 0.75;

/** How far along the top of a node its loops stand. */
export const loopMiddle = ({ x, width }: Rect) => x + Math.min(width / 4, 48);

/** The box a loop takes up, above its node. */
export function loopBox(node: Rect, index: number): Rect {
  // The curve goes a little further out than its ends.
  const half = (LOOP_HALF + index * 10) * 1.3;
  return { x: loopMiddle(node) - half, y: node.y - loopHeight(index), width: half * 2, height: loopHeight(index) };
}

/**
 * A loop standing on the top of a node, towards its left, where edges seldom leave from. Each one before it makes it
 * wider and taller, so that they nest.
 */
function loop(box: Rect, index: number): EdgePath {
  const { y } = box;
  const middle = loopMiddle(box);
  const half = LOOP_HALF + index * 10;
  const start = { x: middle + half, y };
  const end = { x: middle - half, y: y - GAP };
  const up = y - reachOf(index);
  const top = y - loopHeight(index);
  const points = [start, { x: middle + half * 2, y: up }, { x: middle - half * 2, y: up }, end];
  return {
    path: written(points),
    labelX: middle,
    labelY: top,
    at: (t) => pointAt(points, t),
    end,
    chord: { x: end.x - start.x, y: end.y - start.y },
    ...parts(points),
  };
}

/**
 * @param offset For an edge between two nodes, how many places it is bowed to one side, as given by fanOut. For a
 * self-edge, its number among those of its node.
 * @param bend How much further its middle is pushed aside, to keep clear of cards.
 */
export function edgePath(source: Box, target: Box, offset: number, self = false, bend = 0): EdgePath {
  if (self) return loop(source, offset);
  const push = offset * FAN + bend;
  const { start, control, end } = curveOf(source, target, push);
  const points = push === 0 ? [start, end] : [start, control, end];
  const at = (t: number) => between(between(start, control, t), between(control, end, t), t);
  const { x: labelX, y: labelY } = at(0.5);
  return {
    path: written(points),
    labelX,
    labelY,
    at,
    end,
    chord: { x: end.x - start.x, y: end.y - start.y },
    ...parts(points),
  };
}

/** The offset of every edge: those between the same two nodes are spread about the straight line between them. */
export function fanOut(edges: Iterable<{ id: string; sourceId: string; targetId: string }>): Map<string, number> {
  const groups = new Map<string, { id: string; sourceId: string; targetId: string }[]>();
  for (const edge of edges) {
    const { sourceId, targetId } = edge;
    const pair = sourceId < targetId ? `${sourceId} ${targetId}` : `${targetId} ${sourceId}`;
    const group = groups.get(pair);
    if (group) group.push(edge);
    else groups.set(pair, [edge]);
  }
  const offsets = new Map<string, number>();
  for (const group of groups.values()) {
    // By id: the order edges are read in changes, and with it which would pass where.
    group.sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const [index, { id, sourceId, targetId }] of group.entries()) {
      if (sourceId === targetId) offsets.set(id, index);
      // An edge's own left is the other's right when they run opposite ways.
      else offsets.set(id, (index - (group.length - 1) / 2) * (sourceId < targetId ? 1 : -1));
    }
  }
  return offsets;
}
