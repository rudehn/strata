// Where an edge runs between two nodes, and where its name goes.

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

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
   * The line without the parts to leave out, each from 0 to 1 along it. A line always touches its own two cards, so its
   * first and last 8 px are kept whatever is to be left out.
   */
  pieces: (gaps: readonly Span[]) => Piece[];
}

/** A stretch of a line, from 0 at its start to 1 at its end. */
export type Span = readonly [number, number];

/** A part of a line that is drawn. */
export interface Piece {
  path: string;
  /** How far along the line it starts, in px, so that a pattern of dashes goes on evenly past a gap. */
  offset: number;
  /** The stretch of the line it is. */
  from: number;
  to: number;
}

export interface Point {
  x: number;
  y: number;
}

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

/** Where the line from the middle of a box to a point leaves it, and `gap` further on. */
function border(box: Rect, towards: Point, gap: number): Point {
  const from = centre(box);
  const dx = towards.x - from.x;
  const dy = towards.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return from;
  const scale = Math.min(box.width / 2 / Math.abs(dx || 1e-9), box.height / 2 / Math.abs(dy || 1e-9)) + gap / length;
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

const write = ({ x, y }: Point) => `${round(x)},${round(y)}`;
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The quadratic curve of a line between two boxes, its middle pushed this far to one side. A line not pushed is
 * straight, its control point half way.
 */
export function curveOf(source: Rect, target: Rect, push: number): { start: Point; control: Point; end: Point } {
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

/** The point of the Bezier curve through these control points at which each step goes as far as its `t` says. */
function blossom(points: readonly Point[], ts: readonly number[]): Point {
  let left = points;
  for (const t of ts) left = left.slice(1).map((point, i) => between(left[i]!, point, t));
  return left[0]!;
}

const pointAt = (points: readonly Point[], t: number) => blossom(points, Array<number>(points.length - 1).fill(t));

// What a command of path data is called, by how many points follow it.
const COMMANDS = ["", "L", "Q", "C"];

/** Path data for a curve, or for a straight line when two points are given. */
const written = ([first, ...rest]: readonly Point[]) =>
  `M ${write(first!)} ${COMMANDS[rest.length]} ${rest.map(write).join(" ")}`;

// Enough straight steps to measure any curve a layer has to within a small part of a dash.
const STEPS = 64;

/**
 * The parts of a line that are kept.
 * @param points The control points of its curve: two where it is straight.
 */
function piecesOf(points: readonly Point[], gaps: readonly Span[]): Piece[] {
  const whole = [{ path: written(points), offset: 0, from: 0, to: 1 }];
  if (gaps.length === 0) return whole;
  // How far along the line each step of it is.
  const along = [0];
  let last = points[0]!;
  for (let step = 1; step <= STEPS; step++) {
    const point = pointAt(points, step / STEPS);
    along.push(along[step - 1]! + Math.hypot(point.x - last.x, point.y - last.y));
    last = point;
  }
  const length = along[STEPS]!;
  if (length <= ENDS * 2) return whole;
  const lengthAt = (t: number) => {
    const step = Math.floor(t * STEPS);
    const [a, b] = [pointAt(points, step / STEPS), pointAt(points, t)];
    return along[step]! + Math.hypot(b.x - a.x, b.y - a.y);
  };
  const tAt = (far: number) => {
    const step = along.findIndex((value) => value >= far) - 1;
    return (step + (far - along[step]!) / (along[step + 1]! - along[step]!)) / STEPS;
  };
  const [first, final] = [tAt(ENDS), tAt(length - ENDS)];

  const kept: [number, number][] = [];
  let from = 0;
  for (const [a, b] of gaps) {
    const [start, end] = [Math.max(a, first), Math.min(b, final)];
    if (end <= start) continue;
    if (start > from) kept.push([from, start]);
    from = end;
  }
  kept.push([from, 1]);
  const degree = points.length - 1;
  return kept.map(([a, b]) => ({
    // The control points of the stretch from a to b.
    path: written(points.map((_, i) => blossom(points, [...Array<number>(degree - i).fill(a), ...Array<number>(i).fill(b)]))),
    offset: a === 0 ? 0 : round(lengthAt(a)),
    from: a,
    to: b,
  }));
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
    pieces: (gaps) => piecesOf(points, gaps),
  };
}

/**
 * @param offset For an edge between two nodes, how many places it is bowed to one side, as given by fanOut. For a
 * self-edge, its number among those of its node.
 * @param bend How much further its middle is pushed aside, to keep clear of cards.
 */
export function edgePath(source: Rect, target: Rect, offset: number, self = false, bend = 0): EdgePath {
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
    pieces: (gaps) => piecesOf(points, gaps),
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
