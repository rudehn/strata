import type { Point } from "../actions.ts";

/**
 * Writes down where a drag has got to: the cards React Flow moved, and the rest of a selection dragged, which in a large
 * layer it does not have all of.
 *
 * @param moving Where the cards of the drag are, added to here.
 * @param moved The ones React Flow says have moved, and where to.
 * @param settled Where each card was before the drag.
 */
export function takeAlong(
  moving: Map<string, Point>,
  moved: readonly (readonly [string, Point])[],
  selected: ReadonlySet<string>,
  settled: ReadonlyMap<string, Point>,
): void {
  for (const [id, to] of moved) moving.set(id, to);
  const led = moved.find(([id]) => selected.has(id));
  const from = led && settled.get(led[0]);
  if (!from || moved.length === selected.size) return;
  const [dx, dy] = [led[1].x - from.x, led[1].y - from.y];
  const told = new Set(moved.map(([id]) => id));
  for (const id of selected) {
    const was = told.has(id) ? undefined : settled.get(id);
    if (was) moving.set(id, { x: was.x + dx, y: was.y + dy });
  }
}
