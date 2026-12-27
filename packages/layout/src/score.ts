// How good an arrangement is, judged on the lines as the canvas draws them, outside cards included.
import type { Point, Rect } from "@strata/core";
import { edgePath, fanOut, headBox, placeLabels, placeStandIns, routeLines, STAND_IN } from "@strata/core/drawing";
import type { Box, Named } from "@strata/core/drawing";
import type { LayoutInput, Places } from "./input.ts";
import { faultsOf } from "./names.ts";
import type { Drawn, Faults } from "./names.ts";
import { textWidth } from "./widths.ts";

// What each thing costs. A start, set by eye on a trial, and kept here alone so that it can be tuned.
export const WEIGHTS = {
  crossing: 2,
  under: 3,
  /** For each px of the average line. */
  length: 1 / 50,
  /** For each part of 1 that the zoom to fit is below 100%: 1 for each 5 points. */
  shrunk: 20,
  turned: 0.5,
  // Of the names on lines. A name not there is worse than one cut short, which still says something.
  hidden: 4,
  cut: 2,
  ends: 0.5,
  cards: 3,
  names: 3,
  heads: 1,
  through: 1.5,
  near: 0.5,
};
// The screen that an arrangement is to fit, and the room left round it.
const SCREEN = { width: 1100, height: 750 };
const MARGIN = 24;
// Straight steps a line is measured as.
const STEPS = 24;
// How far past its ends a step still counts as met, for rounding would otherwise lose a crossing right between two steps.
const SLACK = 1e-9;

/** Whether the step from a to b meets the one from c to d. Steps that run alongside one another do not. */
function meet(a: Point, b: Point, c: Point, d: Point): boolean {
  const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const across = rx * sy - ry * sx;
  if (across === 0) return false;
  const along = ((c.x - a.x) * sy - (c.y - a.y) * sx) / across;
  const other = ((c.x - a.x) * ry - (c.y - a.y) * rx) / across;
  return along >= -SLACK && along <= 1 + SLACK && other >= -SLACK && other <= 1 + SLACK;
}

/** Whether nothing of one box is within the other. */
const misses = (a: Rect, b: Rect) => a.x > b.x + b.width || b.x > a.x + a.width || a.y > b.y + b.height || b.y > a.y + a.height;

/** Whether nothing of the step from a to b is within the box. */
const stepMisses = (a: Point, b: Point, { x, y, width, height }: Rect) =>
  (a.x < x && b.x < x) || (a.y < y && b.y < y) || (a.x > x + width && b.x > x + width) || (a.y > y + height && b.y > y + height);

/** @param reach The box round the other line. A step outside it is not tried against any of that line's steps. */
const cross = (one: readonly Point[], other: readonly Point[], reach: Rect) =>
  one.some(
    (b, i) =>
      i > 0 && !stepMisses(one[i - 1]!, b, reach) && other.some((d, j) => j > 0 && meet(one[i - 1]!, b, other[j - 1]!, d)),
  );

/** The smallest box round these. */
function around(boxes: readonly Rect[]): Rect {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

/** Every card of the layer and outside it, as the canvas would have them. */
export function boxesOf({ cards, lines, outside }: LayoutInput, places: Places): Map<string, Box> {
  const inner = new Map<string, Box>(cards.map(({ id, width, height }) => [id, { ...places.get(id)!, width, height }]));
  const sideOf = new Map(outside.map(({ id, side }) => [id, side]));
  const beside = placeStandIns({ lines, sideOf, standIns: outside }, inner);
  return new Map([...inner, ...[...beside].map(([id, at]) => [id, { ...at, ...STAND_IN, round: true }] as const)]);
}

const NO_FAULTS: Faults = { hidden: 0, cut: 0, ends: 0, cards: 0, names: 0, heads: 0, through: 0, near: 0 };

/** Everything that an arrangement is scored by, counted. */
export function judge(input: LayoutInput, places: Places) {
  const boxes = boxesOf(input, places);
  const offsets = fanOut(input.lines);
  const routes = routeLines(input.lines, boxes);
  let under = 0;
  let length = 0;
  const said: Named[] = [];
  const unsaid: Named[] = [];
  const drawn = input.lines.map(({ id, sourceId, targetId, says }) => {
    const route = routes.get(id)!;
    under += route.gaps.length;
    const offset = offsets.get(id)!;
    const path = edgePath(boxes.get(sourceId)!, boxes.get(targetId)!, offset, false, route.bend);
    const points = Array.from({ length: STEPS + 1 }, (_, step) => path.at(step / STEPS));
    for (let i = 1; i < points.length; i++) {
      length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    }
    const line = { id, sourceId, targetId, offset };
    if (says) said.push({ ...line, ...says });
    else unsaid.push({ ...line, name: "", ends: "", named: false, small: false });
    // Looked at before the steps are, as most lines are nowhere near one another.
    const reach = around(points.map(({ x, y }) => ({ x, y, width: 0, height: 0 })));
    return { id, sourceId, targetId, points, reach, head: headBox(path.end, path.at(0.9)) };
  });

  let crossings = 0;
  for (const [i, one] of drawn.entries()) {
    for (const other of drawn.slice(i + 1)) {
      const ends = [other.sourceId, other.targetId];
      if (ends.includes(one.sourceId) || ends.includes(one.targetId)) continue;
      if (misses(one.reach, other.reach)) continue;
      if (cross(one.points, other.points, other.reach)) crossings += 1;
    }
  }
  // Without a name there is nothing to place, and nothing to take the time over.
  const faults =
    said.length === 0
      ? NO_FAULTS
      : faultsOf(drawn, [...boxes.values()], said, placeLabels(boxes, [...said, ...unsaid], textWidth, routes));
  return { ...faults, crossings, under, length: drawn.length === 0 ? 0 : length / drawn.length, boxes };
}

/**
 * Lower is better.
 * @param turned How many lines of the layer were turned to run left.
 */
export function scoreOf(input: LayoutInput, places: Places, turned = 0): number {
  const { boxes, crossings, under, length, hidden, cut, ends, cards, names, heads, through, near } = judge(input, places);
  const all = around([...boxes.values()]);
  const zoom = Math.min(1, SCREEN.width / (all.width + MARGIN * 2), SCREEN.height / (all.height + MARGIN * 2));
  return (
    crossings * WEIGHTS.crossing +
    under * WEIGHTS.under +
    length * WEIGHTS.length +
    (boxes.size === 0 ? 0 : (1 - zoom) * WEIGHTS.shrunk) +
    turned * WEIGHTS.turned +
    hidden * WEIGHTS.hidden +
    cut * WEIGHTS.cut +
    ends * WEIGHTS.ends +
    cards * WEIGHTS.cards +
    names * WEIGHTS.names +
    heads * WEIGHTS.heads +
    through * WEIGHTS.through +
    near * WEIGHTS.near
  );
}
