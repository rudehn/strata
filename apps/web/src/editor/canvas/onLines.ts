// Whether a place for a card is on one of the lines of a layer as they are drawn.
import type { LayerLine } from "@strata/core";
import { curveOf, FAN, fanOut, loopBox } from "./edgePaths.ts";
import type { Rect } from "./edgePaths.ts";
import { overlaps } from "./grid.ts";
import { CLEAR, hits } from "./routes.ts";
import type { Routes } from "./routes.ts";

/**
 * @param boxes Where the cards are.
 * @param routes How lines get past cards, as far as that has been worked out. A line not in them is straight.
 * @returns whether a card would be on a line.
 */
export function onLines(
  lines: readonly LayerLine[],
  boxes: ReadonlyMap<string, Rect>,
  routes: Pick<Routes, "get">,
): (card: Rect) => boolean {
  const offsets = fanOut(lines);
  const drawn = lines.flatMap(({ id, sourceId, targetId }) => {
    const [source, target] = [boxes.get(sourceId), boxes.get(targetId)];
    if (!source || !target) return [];
    if (sourceId === targetId) {
      const loop = loopBox(source, offsets.get(id)!);
      return [(card: Rect) => overlaps(card, loop)];
    }
    const { start, control, end } = curveOf(source, target, offsets.get(id)! * FAN + (routes.get(id)?.bend ?? 0));
    return [(card: Rect) => hits(card, CLEAR, start, control, end)];
  });
  return (card) => drawn.some((line) => line(card));
}
