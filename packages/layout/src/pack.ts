// Putting cards in rows, and blocks of cards beside and below one another.
import { collator, SNAP } from "@strata/core";
import type { Point } from "@strata/core";
import type { Card, Places } from "./input.ts";

// Between cards: 24 px are to be left, and a card may be moved by up to 4 to lie on the grid.
export const BETWEEN = 32;
// Between blocks, which have nothing to do with one another.
const APART = 64;
// The shape of a screen, as a width for each of height.
const SHAPE = 1.6;

const onward = (value: number) => Math.ceil(value / SNAP) * SNAP;

export const byTypeAndName = (a: Card, b: Card) =>
  collator.compare(a.type.trim(), b.type.trim()) || collator.compare(a.name.trim(), b.name.trim()) || (a.id < b.id ? -1 : 1);

/**
 * The cards in rows of so many, in the order given, from 0,0. A place in the order may be left empty. A column with no
 * card in it takes no room.
 */
export function gridOf(cards: readonly (Card | undefined)[], columns: number): Places {
  const widths: number[] = [];
  const heights: number[] = [];
  const standing = cards.flatMap((card, i) => (card ? [{ ...card, column: i % columns, row: Math.floor(i / columns) }] : []));
  for (const { width, height, column, row } of standing) {
    widths[column] = Math.max(widths[column] ?? 0, width);
    heights[row] = Math.max(heights[row] ?? 0, height);
  }
  const starts = (sizes: readonly number[]) => {
    let next = 0;
    return sizes.map((size) => {
      const start = next;
      next = onward(start + size + BETWEEN);
      return start;
    });
  };
  const [lefts, tops] = [starts(widths), starts(heights)];
  return new Map(standing.map(({ id, column, row }) => [id, { x: lefts[column]!, y: tops[row]! }]));
}

/** Cards that have their places among themselves. */
export interface Block {
  cards: readonly Card[];
  places: Places;
  /** The cards without any line to another card, which come after all the rest. */
  loose?: boolean;
}

/**
 * The places of all the blocks' cards, from 0,0. Blocks of more cards come first, and each goes to the right of what is
 * there or below it, whichever keeps the whole nearer the shape of a screen.
 */
export function pack(blocks: readonly Block[]): Places {
  const ordered = blocks
    .map((block) => ({ ...block, first: [...block.cards].sort(byTypeAndName)[0]! }))
    .sort(
      (a, b) =>
        Number(a.loose ?? false) - Number(b.loose ?? false) ||
        b.cards.length - a.cards.length ||
        byTypeAndName(a.first, b.first),
    );
  const packed = new Map<string, Point>();
  let width = 0;
  let height = 0;
  for (const { cards, places } of ordered) {
    const boxes = cards.map((card) => ({ ...card, ...places.get(card.id)! }));
    const left = Math.min(...boxes.map(({ x }) => x));
    const top = Math.min(...boxes.map(({ y }) => y));
    const own = {
      width: Math.max(...boxes.map((box) => box.x + box.width)) - left,
      height: Math.max(...boxes.map((box) => box.y + box.height)) - top,
    };
    /** How large the whole would be on a screen with the block put here. */
    const taken = ({ x, y }: Point) => Math.max(Math.max(width, x + own.width) / SHAPE, height, y + own.height);
    const right = { x: onward(width + APART), y: 0 };
    const below = { x: 0, y: onward(height + APART) };
    const at = packed.size === 0 ? { x: 0, y: 0 } : taken(right) <= taken(below) ? right : below;
    for (const { id, x, y } of boxes) packed.set(id, { x: at.x + x - left, y: at.y + y - top });
    width = Math.max(width, at.x + own.width);
    height = Math.max(height, at.y + own.height);
  }
  return packed;
}
