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
  labelX: number;
  labelY: number;
}

interface Point {
  x: number;
  y: number;
}

// How far apart parallel edges pass their middle: room for a name each.
const FAN = 30;
// Left between an arrowhead and the border it points at.
const GAP = 2;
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
 * A loop standing on the top of a node, towards its left, where edges seldom leave from. Each one before it makes it
 * wider and taller, so that they nest.
 */
function loop({ x, y, width }: Rect, index: number): EdgePath {
  const middle = x + Math.min(width / 4, 48);
  const half = LOOP_HALF + index * 10;
  const reach = LOOP + index * LOOP_STEP;
  const start = { x: middle + half, y };
  const end = { x: middle - half, y: y - GAP };
  const up = y - reach;
  return {
    path: `M ${write(start)} C ${write({ x: middle + half * 2, y: up })} ${write({ x: middle - half * 2, y: up })} ${write(end)}`,
    labelX: middle,
    // The top of the curve.
    labelY: y - reach * 0.75,
  };
}

/**
 * @param offset For an edge between two nodes, how many places it is bowed to one side, as given by fanOut. For a
 * self-edge, its number among those of its node.
 */
export function edgePath(source: Rect, target: Rect, offset: number, self = false): EdgePath {
  if (self) return loop(source, offset);
  const from = centre(source);
  const to = centre(target);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const normal = length === 0 ? { x: 0, y: -1 } : { x: (from.y - to.y) / length, y: (to.x - from.x) / length };
  // Twice the distance wanted at the middle, which is how far a quadratic curve goes towards its control point.
  const bend = offset * FAN * 2;
  const control = { x: (from.x + to.x) / 2 + normal.x * bend, y: (from.y + to.y) / 2 + normal.y * bend };
  const start = border(source, control, 0);
  const end = border(target, control, GAP);
  const line = offset === 0 ? `L ${write(end)}` : `Q ${write(control)} ${write(end)}`;
  const middle = offset === 0 ? { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } : control;
  return {
    path: `M ${write(start)} ${line}`,
    labelX: (start.x + 2 * middle.x + end.x) / 4,
    labelY: (start.y + 2 * middle.y + end.y) / 4,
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
    for (const [index, { id, sourceId, targetId }] of group.entries()) {
      if (sourceId === targetId) offsets.set(id, index);
      // An edge's own left is the other's right when they run opposite ways.
      else offsets.set(id, (index - (group.length - 1) / 2) * (sourceId < targetId ? 1 : -1));
    }
  }
  return offsets;
}
