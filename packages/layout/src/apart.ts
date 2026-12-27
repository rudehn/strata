// Pushing cards that are too near away from one another, for what the engine places without keeping them apart.
import type { Point, Rect } from "@strata/core";
import type { Card, Places } from "./input.ts";
import { BETWEEN } from "./pack.ts";

// After so many rounds of pushing without all being apart, there is too little room: all are spread, and it goes on.
const ROUNDS = 500;
const SPREAD = 1.15;
// Pushed this much further than needed, so that rounding does not leave two a hair too near.
const PAST = 0.01;

/**
 * How far two cards are short of having 32 px between them, across and down: they have it where either is 0 or less.
 * Also how far the middle of the second is from that of the first.
 */
export function shortOf(a: Rect, b: Rect) {
  const dx = b.x + b.width / 2 - a.x - a.width / 2;
  const dy = b.y + b.height / 2 - a.y - a.height / 2;
  const shortX = (a.width + b.width) / 2 + BETWEEN - Math.abs(dx);
  const shortY = (a.height + b.height) / 2 + BETWEEN - Math.abs(dy);
  return { dx, dy, shortX, shortY };
}

/**
 * The cards pushed apart until there are 32 px between every two, one way or the other.
 * @param places Where the cards are to start from.
 */
export function apart(cards: readonly Card[], places: Places): Places {
  // By id, which parts two cards at one point: the first goes up.
  const boxes = [...cards]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((card) => ({ ...card, ...places.get(card.id)! }));
  for (let round = 1; ; round++) {
    let moved = false;
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        const { dx, dy, shortX, shortY } = shortOf(a, b);
        if (shortX <= 0 || shortY <= 0) continue;
        moved = true;
        const across = shortX < shortY;
        const half = (((across ? dx : dy) < 0 ? -1 : 1) * ((across ? shortX : shortY) + PAST)) / 2;
        if (across) [a.x, b.x] = [a.x - half, b.x + half];
        else [a.y, b.y] = [a.y - half, b.y + half];
      }
    }
    if (!moved) return new Map<string, Point>(boxes.map(({ id, x, y }) => [id, { x, y }]));
    if (round % ROUNDS === 0) {
      for (const box of boxes) {
        box.x *= SPREAD;
        box.y *= SPREAD;
      }
    }
  }
}
