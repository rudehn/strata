// Where a new node can go without landing on another.
import type { Point, Rect } from "./edgePaths.ts";
import { Grid, overlaps } from "./grid.ts";

const MARGIN = 16;
// A step of the search: a multiple of the grid.
const STEP = 24;
const CELL = 256;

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
      for (const [column, row] of [[step, -ring], [step, ring], [-ring, step], [ring, step]] as const) {
        const distance = Math.hypot(column, row) * STEP;
        if (distance >= nearest) continue;
        const spot = { x: wanted.x + column * STEP, y: wanted.y + row * STEP };
        if (free(spot)) [best, nearest] = [spot, distance];
      }
    }
  }
  return best!;
}
