// Where a new node can go without landing on another.
import type { Point, Rect } from "./geometry.ts";
import { Grid, overlaps } from "./grid.ts";
import { snap } from "./places.ts";

const MARGIN = 16;
// A step of the search: a multiple of the grid.
const STEP = 24;
const CELL = 256;
// Above this width or height a search step by step takes too long, among many cards.
const SEARCHED = 1024;

/**
 * Where among the spots up to `steps` to each side of `wanted` to go: the nearest free one. Of those as near as each
 * other, the one in the smallest square round `wanted`, and in that square below comes first, then right, as a list
 * is read.
 */
function nearestOf(blocked: Uint8Array, steps: number): { column: number; row: number } | undefined {
  let best: { column: number; row: number } | undefined;
  let [distance, ring, turn] = [Infinity, Infinity, Infinity];
  for (let row = -steps, at = 0; row <= steps; row++) {
    for (let column = -steps; column <= steps; column++, at++) {
      if (blocked[at]) continue;
      const far = column * column + row * row;
      if (far > distance) continue;
      const square = Math.max(Math.abs(column), Math.abs(row));
      // The order in which the sides of a square are walked: below, right, left, above.
      const order =
        row === square
          ? (column + square) * 4
          : column === square
            ? (row + square) * 4 + 1
            : column === -square
              ? (row + square) * 4 + 2
              : (column + square) * 4 + 3;
      if (far === distance && (square > ring || (square === ring && order > turn))) continue;
      [best, distance, ring, turn] = [{ column, row }, far, square, order];
    }
  }
  return best;
}

/** What cards have taken, each with its margin, looked up by where it is, as there may be very many. */
export class Spots {
  readonly #grid = new Grid<Rect>(CELL);

  constructor(taken: readonly Rect[] = []) {
    for (const card of taken) this.add(card);
  }

  add({ x, y, width, height }: Rect): void {
    const kept = { x: x - MARGIN, y: y - MARGIN, width: width + MARGIN * 2, height: height + MARGIN * 2 };
    this.#grid.add(this.#grid.cells(kept), kept);
  }

  #isFree(card: Rect): boolean {
    for (const key of this.#grid.cells(card)) {
      if (this.#grid.at(key).some((other) => overlaps(card, other))) return false;
    }
    return true;
  }

  /** Which of the spots up to `steps` to each side of `wanted` a card of this size cannot go to, row by row. */
  #blocked(wanted: Point, { width, height }: { width: number; height: number }, steps: number): Uint8Array {
    const across = steps * 2 + 1;
    const blocked = new Uint8Array(across * across);
    const reach = steps * STEP;
    const window = { x: wanted.x - reach, y: wanted.y - reach, width: reach * 2 + width, height: reach * 2 + height };
    // The first and last steps at which a card of this length overlaps what is from `start` to `end`.
    const span = (from: number, length: number, start: number, end: number) =>
      [
        Math.max(-steps, Math.floor((start - length - from) / STEP) + 1),
        Math.min(steps, Math.ceil((end - from) / STEP) - 1),
      ] as const;
    for (const other of this.#grid.near(window)) {
      const [left, right] = span(wanted.x, width, other.x, other.x + other.width);
      const [top, bottom] = span(wanted.y, height, other.y, other.y + other.height);
      if (left > right) continue;
      for (let row = top; row <= bottom; row++) {
        const start = (row + steps) * across + steps;
        blocked.fill(1, start + left, start + right + 1);
      }
    }
    return blocked;
  }

  /**
   * The place nearest to `wanted`, its top left corner, where a card of this size keeps a margin to every other.
   * It looks in ever wider squares round it, up to those `reach` away.
   */
  nearest(wanted: Point, size: { width: number; height: number }, reach = Infinity): Point | undefined {
    if (this.#isFree({ ...wanted, ...size })) return wanted;
    const last = Math.floor(reach / STEP);
    for (let steps = Math.min(8, last); ; steps = Math.min(steps * 2, last)) {
      const found = nearestOf(this.#blocked(wanted, size, steps), steps);
      // One in a corner of the square can be farther off than one just outside it, so a wider square is looked at.
      if (found && (steps === last || Math.hypot(found.column, found.row) <= steps)) {
        return { x: wanted.x + found.column * STEP, y: wanted.y + found.row * STEP };
      }
      if (steps === last) return undefined;
    }
  }
}

/** The place nearest to `wanted` where a card of this size keeps a margin to all that is taken. */
export function freeSpot(wanted: Point, size: { width: number; height: number }, taken: readonly Rect[]): Point {
  return new Spots(taken).nearest(wanted, size)!;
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
