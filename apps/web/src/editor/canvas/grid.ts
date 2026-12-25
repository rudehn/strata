// Things on the plane, looked up by the squares they touch.
import type { Point, Rect } from "./edgePaths.ts";

// Room for coordinates far beyond any model, with a key that is still a whole number held exactly.
const SPAN = 0x200000;
const HALF = SPAN / 2;
// A line across the whole of a vast model is walked in no more steps than this.
const STEPS = 4096;

export class Grid<T> {
  readonly #cells = new Map<number, T[]>();
  readonly #size: number;

  /** @param size The side of the squares. */
  constructor(size: number) {
    this.#size = size;
  }

  #key(column: number, row: number): number {
    return (column + HALF) * SPAN + row + HALF;
  }

  /** The squares a box touches. */
  cells({ x, y, width, height }: Rect): number[] {
    const size = this.#size;
    const keys: number[] = [];
    const [right, bottom] = [Math.floor((x + width) / size), Math.floor((y + height) / size)];
    for (let column = Math.floor(x / size); column <= right; column++) {
      for (let row = Math.floor(y / size); row <= bottom; row++) keys.push(this.#key(column, row));
    }
    return keys;
  }

  /** The squares within `reach` of the line from a to b, and hardly any others, however it slopes. */
  strip(a: Point, b: Point, reach: number): number[] {
    const size = this.#size;
    const keys: number[] = [];
    const [left, right] = a.x < b.x ? [a, b] : [b, a];
    const dx = right.x - left.x;
    const last = Math.floor((right.x + reach) / size);
    for (let column = Math.floor((left.x - reach) / size); column <= last; column++) {
      // The stretch of the line that is within reach of this column.
      const from = dx === 0 ? 0 : Math.max(0, Math.min(1, (column * size - reach - left.x) / dx));
      const to = dx === 0 ? 1 : Math.max(0, Math.min(1, ((column + 1) * size + reach - left.x) / dx));
      const [y1, y2] = [left.y + (right.y - left.y) * from, left.y + (right.y - left.y) * to];
      const bottom = Math.floor((Math.max(y1, y2) + reach) / size);
      for (let row = Math.floor((Math.min(y1, y2) - reach) / size); row <= bottom; row++) keys.push(this.#key(column, row));
    }
    return keys;
  }

  /** What is in any of these squares, each once. */
  within(keys: readonly number[]): Set<T> {
    const found = new Set<T>();
    for (const key of keys) for (const item of this.#cells.get(key) ?? []) found.add(item);
    return found;
  }

  /** The squares along a line through these points, and next to it where it passes close by. */
  along(points: readonly Point[]): number[] {
    const keys = new Set<number>();
    const size = this.#size;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      const steps = Math.min(STEPS, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (size / 4)) || 1);
      for (let step = 0; step <= steps; step++) {
        const x = a.x + ((b.x - a.x) * step) / steps;
        const y = a.y + ((b.y - a.y) * step) / steps;
        for (const key of this.cells({ x: x - 8, y: y - 8, width: 16, height: 16 })) keys.add(key);
      }
    }
    return [...keys];
  }

  add(keys: readonly number[], item: T): void {
    for (const key of keys) {
      const cell = this.#cells.get(key);
      if (cell) cell.push(item);
      else this.#cells.set(key, [item]);
    }
  }

  remove(keys: readonly number[], item: T): void {
    for (const key of keys) {
      const cell = this.#cells.get(key);
      const at = cell?.indexOf(item) ?? -1;
      if (at >= 0) cell!.splice(at, 1);
      if (cell?.length === 0) this.#cells.delete(key);
    }
  }

  /** What is in one square. */
  at(key: number): readonly T[] {
    return this.#cells.get(key) ?? [];
  }

  /** What is in the squares a box touches: all that could be in the box, and more, each once. */
  near(box: Rect): Set<T> {
    return this.within(this.cells(box));
  }
}

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
