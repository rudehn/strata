// The layouts: each tries a few variations, and gives the one with the best score.
import type { ElkNode } from "elkjs/lib/elk-api.js";
import type { LayoutInput, LayoutKind, Places } from "./input.ts";
import { byTypeAndName, gridOf } from "./pack.ts";
import { scoreOf } from "./score.ts";

// The most cards for which every variation is tried. Work is limited by size alone, as a limit by the clock would give
// a slow computer another result than a fast one.
const MANY = 150;

/** What ELK does. */
export interface Engine {
  layout(graph: ElkNode): Promise<ElkNode>;
}

export const needsEngine = (input: LayoutInput, kind: LayoutKind): boolean =>
  kind !== "grid" && kind !== "radial" && input.lines.length > 0;

/** One way of laying out a layer, from 0,0. */
type Variation = () => Places | Promise<Places>;

/** Grids of as many columns as rows, more or less. The first is the plain one. */
function grids({ cards }: LayoutInput): Variation[] {
  const sorted = [...cards].sort(byTypeAndName);
  const square = Math.ceil(Math.sqrt(cards.length));
  return [square, square - 1, square + 1, square + 2]
    .filter((columns) => columns > 0)
    .map((columns) => () => gridOf(sorted, columns));
}

/** @returns null once `stale` says that the answer is no longer wanted. Asked between variations. */
export async function arrange(
  input: LayoutInput,
  kind: LayoutKind,
  engine: Engine | null,
  stale?: () => boolean,
): Promise<Places | null> {
  // Without lines there is nothing for a layout to go by but the cards themselves, which the grid does.
  if (kind !== "grid" && input.lines.length > 0) throw new Error(`The ${kind} layout is not built yet`);
  const all = grids(input);
  const variations = input.cards.length > MANY ? all.slice(0, 1) : all;

  /** As the layout has it, moved to where the arrangement there is starts. */
  const placed = (places: Places): Places =>
    new Map([...places].map(([id, { x, y }]) => [id, { x: x + input.corner.x, y: y + input.corner.y }]));
  let best: { places: Places; score: number } | undefined;
  for (const variation of variations) {
    if (stale?.()) return null;
    const places = placed(await variation());
    // With nothing to choose between, nothing needs judging. A tie is won by the one tried first.
    const score = variations.length > 1 ? scoreOf(input, places) : 0;
    if (!best || score < best.score) best = { places, score };
  }
  return best!.places;
}
