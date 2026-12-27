// Cards that nothing tells apart in a drawing, which a layout puts in whatever order it comes to.
import type { LineEnds } from "@strata/core/drawing";
import type { Card, Places } from "./input.ts";
import { byTypeAndName } from "./pack.ts";

/** For each card with a line, what it is joined to and how: the lines it has to and from each other card. */
function joins(lines: readonly LineEnds[]): Map<string, string> {
  const counts = new Map<string, Map<string, [out: number, into: number]>>();
  const count = (of: string, other: string, way: 0 | 1) => {
    const others = counts.get(of) ?? new Map<string, [number, number]>();
    counts.set(of, others);
    const found = others.get(other) ?? [0, 0];
    others.set(other, found);
    found[way] += 1;
  };
  for (const { sourceId, targetId } of lines) {
    count(sourceId, targetId, 0);
    count(targetId, sourceId, 1);
  }
  return new Map([...counts].map(([id, others]) => [id, JSON.stringify([...others].sort(([a], [b]) => (a < b ? -1 : 1)))]));
}

/**
 * Cards of one size, in one column, with the same lines to the same cards could swap places and leave the drawing much the
 * same: not wholly, as the way a line bends goes by ids, so now and then a crossing comes or goes.
 * The places that such cards hold together go to them from the top down by type and then name, as in the grid.
 * @param lines All lines of the layer, those to outside cards included.
 */
export function inOrder(cards: readonly Card[], lines: readonly LineEnds[], places: Places): Places {
  const joined = joins(lines);
  const alike = new Map<string, Card[]>();
  for (const card of cards) {
    const key = [places.get(card.id)!.x, card.width, card.height, joined.get(card.id)].join(" ");
    const found = alike.get(key);
    if (found) found.push(card);
    else alike.set(key, [card]);
  }
  const ordered = new Map(places);
  for (const group of alike.values()) {
    const held = group.map(({ id }) => places.get(id)!).sort((a, b) => a.y - b.y);
    for (const [at, { id }] of group.sort(byTypeAndName).entries()) ordered.set(id, held[at]!);
  }
  return ordered;
}
