// Where a new node can go without landing on another.
import type { Point, Rect } from "./edgePaths.ts";
import { Grid, overlaps } from "./grid.ts";
import { snap } from "./places.ts";

const MARGIN = 16;
// A step of the search: a multiple of the grid.
const STEP = 24;
const CELL = 256;
// Above this width or height a search step by step takes too long, among many cards.
const SEARCHED = 1024;

/**
 * The place nearest to `wanted`, its top left corner, where a card of this size keeps a margin to every other.
 * It looks in ever wider squares round it.
 */
export function freeSpot(wanted: Point, size: { width: number; height: number }, taken: readonly Rect[]): Point {
  // Each card with its margin, looked up by where it is, as there may be very many.
  const grid = new Grid<Rect>(CELL);
  for (const { x, y, width, height } of taken) {
    const kept = { x: x - MARGIN, y: y - MARGIN, width: width + MARGIN * 2, height: height + MARGIN * 2 };
    grid.add(grid.cells(kept), kept);
  }
  const free = ({ x, y }: Point) => {
    const card = { x, y, ...size };
    for (const key of grid.cells(card)) if (grid.at(key).some((other) => overlaps(card, other))) return false;
    return true;
  };
  if (free(wanted)) return wanted;
  let best: Point | undefined;
  let nearest = Infinity;
  // A square's sides are at least as far off as its number of steps, so none beyond the best found can beat it.
  for (let ring = 1; ring * STEP < nearest; ring++) {
    for (let step = -ring; step <= ring; step++) {
      // The first of those as near as each other is kept, so below comes first, then right, as a list is read.
      for (const [column, row] of [[step, ring], [ring, step], [-ring, step], [step, -ring]] as const) {
        const distance = Math.hypot(column, row) * STEP;
        if (distance >= nearest) continue;
        const spot = { x: wanted.x + column * STEP, y: wanted.y + row * STEP };
        if (free(spot)) [best, nearest] = [spot, distance];
      }
    }
  }
  return best!;
}

const apart = (a: Rect, b: Rect) =>
  !overlaps(a, { x: b.x - MARGIN, y: b.y - MARGIN, width: b.width + MARGIN * 2, height: b.height + MARGIN * 2 });

/**
 * As freeSpot, for a whole arrangement of nodes moved or copied together, which can be very large. A large one goes
 * where it is wanted, or beside that, or else below everything.
 */
export function roomFor(wanted: Point, size: { width: number; height: number }, taken: readonly Rect[]): Point {
  if (taken.length === 0) return wanted;
  const { width, height } = size;
  if (width <= SEARCHED && height <= SEARCHED) return freeSpot(wanted, size, taken);
  const { x, y } = wanted;
  const [across, down] = [snap(width + MARGIN * 2), snap(height + MARGIN * 2)];
  const beside = [wanted, { x, y: y + down }, { x: x + across, y }, { x: x - across, y }, { x, y: y - down }];
  const found = beside.find((at) => taken.every((other) => apart({ ...at, ...size }, other)));
  if (found) return found;
  let [left, bottom] = [Infinity, -Infinity];
  for (const other of taken) {
    left = Math.min(left, other.x);
    bottom = Math.max(bottom, other.y + other.height);
  }
  return { x: snap(left), y: snap(bottom + MARGIN * 2) };
}
