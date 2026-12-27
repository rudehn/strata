// What is wrong with the names on the lines of an arrangement, placed where the canvas would place them. Counted in the
// model's own px, so that none of it depends on how far in the view is.
import { overlaps } from "@strata/core";
import type { Point, Rect } from "@strata/core";
import { labelBox, lengthInside, showsWhole } from "@strata/core/drawing";
import type { Label, Named } from "@strata/core/drawing";
import { textWidth } from "./widths.ts";

/** A line as it is drawn: its straight pieces, and the box of its arrowhead. */
export interface Drawn {
  id: string;
  points: readonly Point[];
  head: Rect;
}

export interface Faults {
  /** Names there was no room for at all. */
  hidden: number;
  /** Names cut short. */
  cut: number;
  /** Lines whose second row, where they really end, is left out. */
  ends: number;
  /** Cards that names cover. */
  cards: number;
  /** Pairs of names that cover one another. */
  names: number;
  /** Arrowheads under a name. */
  heads: number;
  /** Other lines that run through a name. */
  through: number;
  /** Other lines that pass closer to a name than is clear, without running through it. */
  near: number;
}

// How far from a name another line has to pass for it to be plain that the name is not that line's.
const CLEAR = 6;
// Less of a line than this in a box is its corner being clipped, which hides nothing.
const CLIPPED = 3;

const grown = ({ x, y, width, height }: Rect, by: number): Rect => ({
  x: x - by,
  y: y - by,
  width: width + by * 2,
  height: height + by * 2,
});

/** How much of the line is in the box, as far as it takes to say whether it is more than a clipped corner. */
function runsIn(box: Rect, points: readonly Point[]): boolean {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += lengthInside(box, points[i - 1]!, points[i]!);
    if (length > CLIPPED) return true;
  }
  return false;
}

/**
 * @param lines Every line, those that say nothing too, which names have to keep clear of all the same.
 * @param boxes The cards, those outside the layer too.
 * @param said The lines that say something.
 * @param labels Where the name of each went.
 */
export function faultsOf(
  lines: readonly Drawn[],
  boxes: readonly Rect[],
  said: readonly Named[],
  labels: ReadonlyMap<string, Label>,
): Faults {
  const faults: Faults = { hidden: 0, cut: 0, ends: 0, cards: 0, names: 0, heads: 0, through: 0, near: 0 };
  const shown: Rect[] = [];
  for (const line of said) {
    const label = labels.get(line.id);
    if (!label || label.width === 0) {
      faults.hidden += 1;
      continue;
    }
    if (!showsWhole(textWidth, line, label)) faults.cut += 1;
    if (line.ends && !label.ends) faults.ends += 1;
    const box = labelBox(label);
    const clear = grown(box, CLEAR);
    faults.cards += boxes.filter((card) => overlaps(card, box)).length;
    faults.names += shown.filter((other) => overlaps(other, box)).length;
    shown.push(box);
    for (const other of lines) {
      if (overlaps(other.head, box)) faults.heads += 1;
      if (other.id === line.id || !runsIn(clear, other.points)) continue;
      if (runsIn(box, other.points)) faults.through += 1;
      else faults.near += 1;
    }
  }
  return faults;
}
