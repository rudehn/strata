import type { Point } from "../actions.ts";

/**
 * Writes down where a drag has got to. Every card of it has gone as far as the lead has, which is all that is asked of
 * React Flow: of a large layer it does not hold all the cards, and says of those it let go that they are where it last
 * had them.
 *
 * @param moving Where the cards of the drag are, added to here.
 * @param moved Where React Flow says cards are now.
 * @param drag The card to measure by, which React Flow is kept holding, and where each card was when the drag began.
 * @param selected What goes along when the lead is one of them; else the lead goes alone.
 */
export function takeAlong(
  moving: Map<string, Point>,
  moved: readonly (readonly [string, Point])[],
  { lead, from }: { lead: string; from: ReadonlyMap<string, Point> },
  selected: ReadonlySet<string>,
): void {
  const to = moved.find(([id]) => id === lead)?.[1];
  const start = from.get(lead);
  if (!to || !start) return;
  const [dx, dy] = [to.x - start.x, to.y - start.y];
  for (const id of selected.has(lead) ? selected : [lead]) {
    const was = from.get(id);
    if (was) moving.set(id, { x: was.x + dx, y: was.y + dy });
  }
}
