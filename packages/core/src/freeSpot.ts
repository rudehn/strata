// Where a new node can go without landing on another.
import type { Point, Rect } from "./geometry.ts";
import { Grid, overlaps } from "./grid.ts";
import { snap } from "./places.ts";

const MARGIN = 16;
// A step of the search: a multiple of the grid.
const STEP = 24;
const CELL = 256;
// Beyond this, to any side, the grid has no squares and positions lose their fractions. No new card goes there.
export const FAR = 1e8;
// A card or a search over more squares than this is not looked up square by square.
const SQUARES = 64;
// A search has no more spots than this to each side; one that goes farther takes them farther apart.
const SPOTS = 256;
// How much farther off a place is worth going to, to be on no line.
const NEARBY = 256;
// Above this width or height a search step by step takes too long, among many cards.
const SEARCHED = 1024;

type Size = { width: number; height: number };

/**
 * Where among the spots up to `steps` to each side of `wanted` to go: the nearest free one that `accepts`. Of those as near as each
 * other, the one in the smallest square round `wanted`, and in that square below comes first, then right, as a list
 * is read.
 */
function nearestOf(
  blocked: Uint8Array,
  steps: number,
  accepts?: (column: number, row: number) => boolean,
): { column: number; row: number } | undefined {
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
      if (accepts && !accepts(column, row)) continue;
      [best, distance, ring, turn] = [{ column, row }, far, square, order];
    }
  }
  return best;
}

/** How many squares of the grid a box touches, or endlessly many if it goes beyond them. */
function squaresOf({ x, y, width, height }: Rect): number {
  if (x < -FAR || y < -FAR || x + width > FAR || y + height > FAR) return Infinity;
  const across = Math.floor((x + width) / CELL) - Math.floor(x / CELL) + 1;
  return across * (Math.floor((y + height) / CELL) - Math.floor(y / CELL) + 1);
}

const clamped = (value: number) => Math.min(FAR, Math.max(-FAR, value));

/**
 * What cards have taken, each with its margin, looked up by where it is, as there may be very many. A model may hold
 * a card of any size anywhere, so those too large or too far off for the grid are kept in a list.
 */
export class Spots {
  readonly #grid = new Grid<Rect>(CELL);
  readonly #gridded: Rect[] = [];
  readonly #others: Rect[] = [];

  constructor(taken: readonly Rect[] = []) {
    for (const card of taken) this.add(card);
  }

  add({ x, y, width, height }: Rect): void {
    const kept = { x: x - MARGIN, y: y - MARGIN, width: width + MARGIN * 2, height: height + MARGIN * 2 };
    if (squaresOf(kept) > SQUARES) {
      this.#others.push(kept);
    } else {
      this.#grid.add(this.#grid.cells(kept), kept);
      this.#gridded.push(kept);
    }
  }

  /** All that could be in the box, and more. */
  #near(box: Rect): Iterable<Rect>[] {
    // For a very large box, going through the cards is quicker than through its squares.
    const all = squaresOf(box) > this.#gridded.length + SQUARES;
    return [all ? this.#gridded : this.#grid.near(box), this.#others];
  }

  #isFree(card: Rect): boolean {
    return this.#near(card).every((cards) => {
      for (const other of cards) if (overlaps(card, other)) return false;
      return true;
    });
  }

  /** Which of the spots up to `steps` to each side of `wanted` a card of this size cannot go to, row by row. */
  #blocked(wanted: Point, { width, height }: Size, steps: number, step: number) {
    const across = steps * 2 + 1;
    const blocked = new Uint8Array(across * across);
    const reach = steps * step;
    const window = { x: wanted.x - reach, y: wanted.y - reach, width: reach * 2 + width, height: reach * 2 + height };
    // The first and last steps at which a card of this length overlaps what is from `start` to `end`.
    const span = (from: number, length: number, start: number, end: number) =>
      [
        Math.max(-steps, Math.floor((start - length - from) / step) + 1),
        Math.min(steps, Math.ceil((end - from) / step) - 1),
      ] as const;
    for (const cards of this.#near(window)) {
      for (const other of cards) {
        const [left, right] = span(wanted.x, width, other.x, other.x + other.width);
        const [top, bottom] = span(wanted.y, height, other.y, other.y + other.height);
        if (left > right) continue;
        for (let row = top; row <= bottom; row++) {
          const start = (row + steps) * across + steps;
          blocked.fill(1, start + left, start + right + 1);
        }
      }
    }
    return blocked;
  }

  /**
   * The free place nearest to `wanted` that `accepts`, if there is one less than `within` away.
   */
  nearby(wanted: Point, size: Size, within: number, accepts: (at: Point) => boolean): Point | undefined {
    const from = { x: clamped(wanted.x), y: clamped(wanted.y) };
    const steps = Math.ceil(within / STEP);
    const at = (column: number, row: number) => ({ x: from.x + column * STEP, y: from.y + row * STEP });
    const found = nearestOf(
      this.#blocked(from, size, steps, STEP),
      steps,
      (column, row) => Math.hypot(column, row) * STEP < within && accepts(at(column, row)),
    );
    return found && at(found.column, found.row);
  }

  /**
   * The place nearest to `wanted`, its top left corner, where a card of this size keeps a margin to every other.
   * It looks in ever wider squares round it, up to those `reach` away, and far off at spots farther apart.
   */
  nearest(wanted: Point, size: Size, reach = Infinity): Point | undefined {
    const from = { x: clamped(wanted.x), y: clamped(wanted.y) };
    if (this.#isFree({ ...from, ...size })) return from;
    const last = Math.min(SPOTS, Math.floor(reach / STEP));
    let steps = Math.min(8, last);
    let step = STEP;
    for (;;) {
      const found = nearestOf(this.#blocked(from, size, steps, step), steps);
      // One in a corner of the square can be farther off than one just outside it, so a wider square is looked at.
      const sure = found && Math.hypot(found.column, found.row) <= steps;
      const widest = reach === Infinity ? steps * step >= FAR : steps === last;
      if (found && (sure || widest)) return { x: from.x + found.column * step, y: from.y + found.row * step };
      if (widest) return undefined;
      if (steps < last) steps = Math.min(steps * 2, last);
      else step *= 2;
    }
  }
}

/**
 * The place nearest to `wanted` where a card of this size keeps a margin to all that is taken.
 *
 * @param crossed Whether a card there would be on a line. Such a place is taken only if none that is free of them is
 * nearby.
 */
export function freeSpot(wanted: Point, size: Size, taken: readonly Rect[], crossed?: (card: Rect) => boolean): Point {
  const spots = new Spots(taken);
  // Nothing is free only where cards cover all there is room for, and then it may as well be where it was wanted.
  const nearest = spots.nearest(wanted, size) ?? wanted;
  const bare = (at: Point) => !crossed?.({ ...at, ...size });
  return bare(nearest) ? nearest : (spots.nearby(wanted, size, NEARBY, bare) ?? nearest);
}

const apart = (a: Rect, b: Rect) =>
  !overlaps(a, { x: b.x - MARGIN, y: b.y - MARGIN, width: b.width + MARGIN * 2, height: b.height + MARGIN * 2 });

/**
 * As freeSpot, for a whole arrangement of nodes moved or copied together, which can be very large. A large one goes
 * where it is wanted, or beside that, or else below everything.
 */
export function roomFor(wanted: Point, size: Size, taken: readonly Rect[], crossed?: (card: Rect) => boolean): Point {
  if (taken.length === 0) return wanted;
  const { width, height } = size;
  if (width <= SEARCHED && height <= SEARCHED) return freeSpot(wanted, size, taken, crossed);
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
