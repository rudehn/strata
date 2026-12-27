// Where the cards for what is outside a layer stand: in a column on each side of what is inside it, which bows out
// where its lines would be steep.
import type { Point, Rect } from "../geometry.ts";
import { isMore } from "../layers.ts";
import type { Side } from "../layers.ts";
import { collator } from "../order.ts";
import { SNAP } from "../places.ts";
import { DEFAULT_NODE_SIZE } from "../schema.ts";
import { FAN } from "./edgePaths.ts";
import type { LineEnds } from "./routes.ts";

export const STAND_IN = DEFAULT_NODE_SIZE;
// Between a column and the contents: room for a connection's name.
const BESIDE = 160;
const BETWEEN = 24;
const STEP = STAND_IN.height + BETWEEN;
// From the middle of a column to the middle of a card at the edge of the contents beside it.
const REACH = BESIDE + (STAND_IN.width + DEFAULT_NODE_SIZE.width) / 2;
// The furthest a line can rise from a card in a straight column and pass the next one, and the same where two lines
// join the card to the same place, which bows both to the side.
const STEEPEST = 2 * STEP + SNAP;
const STEEPEST_PAIRED = 1.5 * STEP + SNAP;

/**
 * From one card of a column to the next: more than the least where lines fan out from them, which would otherwise run
 * behind the card beside.
 * @param one How far the outermost line of a card is from the middle one, in places of a fan, and `next` of the other.
 * Half a place between them, as with two lines from one card, needs no more room.
 */
const apart = (one: number, next: number) =>
  STEP + Math.ceil((1.5 * FAN * Math.max(0, one + next - 0.5)) / SNAP) * SNAP;

/**
 * How far further out than its column each card of a run stands, when the lines from a straight one would run over its
 * cards. It bows out in an arc about a point level with its middle, as far from its end cards as the contents are: the
 * lines to there run along the arc's radii, so they pass between the cards instead of over them.
 * @param downs How far below the top of the run each card is.
 */
function bow(downs: readonly number[]): number[] {
  const half = downs.at(-1)! / 2;
  return downs.map((down) => Math.sqrt(REACH ** 2 + half ** 2 - (down - half) ** 2) - REACH);
}

/** Cards of a column that stand together. */
interface Run {
  top: number;
  /** How far below the top each of its cards is. */
  downs: number[];
}

/**
 * Where the runs of a column start. Each card would stand at its own `top`; those that would be too close stand together
 * as one run, centred on what they want between them.
 * @param wanted In ascending order of `top`.
 */
function stacked(wanted: readonly { top: number; fan: number }[]): Run[] {
  const runs: (Run & { sum: number; first: number; last: number })[] = [];
  for (const { top, fan } of wanted) {
    let run = { top, downs: [0], sum: top, first: fan, last: fan };
    for (let above = runs.at(-1); above; above = runs.at(-1)) {
      const by = above.downs.at(-1)! + apart(above.last, run.first);
      if (above.top + by <= run.top) break;
      runs.pop();
      const downs = [...above.downs, ...run.downs.map((down) => down + by)];
      const sum = above.sum + run.sum - by * run.downs.length;
      run = { top: sum / downs.length, downs, sum, first: above.first, last: run.last };
    }
    runs.push(run);
  }
  return runs;
}

/** What of a layer's view the places of its outside cards go by. A LayerView is one. */
export interface OutsideView {
  lines: readonly LineEnds[];
  sideOf: ReadonlyMap<string, Side>;
  standIns: readonly { id: string; name: string }[];
}

/**
 * The cards for what is outside stand in a column on the side the view gives each. A column is ordered by the middle
 * height of what its connections reach, and each card is level with that where there is room, those that would overlap
 * being centred together on it. The card for what is left out is the last of its column. Where lines would be steep,
 * the middle of a run bows further out.
 * @param boxes Where the nodes of the layer are.
 */
export function placeStandIns(view: OutsideView, boxes: ReadonlyMap<string, Rect>): ReadonlyMap<string, Point> {
  const reached = new Map<string, { heights: number; lines: number; to: Map<string, number> }>(
    [...view.sideOf.keys()].map((id) => [id, { heights: 0, lines: 0, to: new Map<string, number>() }]),
  );
  for (const { sourceId, targetId } of view.lines) {
    for (const [standIn, other] of [[sourceId, targetId], [targetId, sourceId]] as const) {
      const found = reached.get(standIn);
      const box = boxes.get(other);
      if (!found || !box) continue;
      found.heights += box.y + box.height / 2;
      found.lines += 1;
      found.to.set(other, (found.to.get(other) ?? 0) + 1);
    }
  }

  let left = Infinity;
  let right = -Infinity;
  for (const { x, width } of boxes.values()) {
    left = Math.min(left, x);
    right = Math.max(right, x + width);
  }
  const snap = (value: number) => Math.round(value / SNAP) * SNAP;
  const columns: { side: Side; x: number; out: number }[] = [
    { side: "left", x: Math.floor((left - BESIDE - STAND_IN.width) / SNAP) * SNAP, out: -1 },
    { side: "right", x: Math.ceil((right + BESIDE) / SNAP) * SNAP, out: 1 },
  ];
  const names = new Map(view.standIns.map((node) => [node.id, node.name.trim()]));
  const places = new Map<string, Point>();
  for (const { side, x, out } of columns) {
    const column = [...reached]
      .filter(([id, found]) => found.lines > 0 && view.sideOf.get(id) === side)
      .map(([id, { heights, lines, to }]) => ({
        id,
        name: names.get(id) ?? "",
        last: isMore(id),
        middle: heights / lines,
        paired: lines > to.size,
        fan: (Math.max(...to.values()) - 1) / 2,
      }))
      .sort(
        (a, b) =>
          Number(a.last) - Number(b.last) ||
          a.middle - b.middle ||
          collator.compare(a.name, b.name) ||
          (a.id < b.id ? -1 : 1),
      );
    // Stacking wants them in ascending order, which the last one need not be by what it reaches.
    const [before, final] = [column.at(-2), column.at(-1)];
    if (final?.last && before) final.middle = Math.max(final.middle, before.middle);
    let next = 0;
    for (const { top, downs } of stacked(column.map(({ middle, fan }) => ({ top: middle - STAND_IN.height / 2, fan })))) {
      const run = column.slice(next, (next += downs.length));
      const y = (at: number) => snap(top) + downs[at]!;
      const steep = run.some(
        ({ middle, paired }, at) => Math.abs(y(at) + STAND_IN.height / 2 - middle) > (paired ? STEEPEST_PAIRED : STEEPEST),
      );
      const further = steep ? bow(downs) : [];
      for (const [at, { id }] of run.entries()) places.set(id, { x: x + out * snap(further[at] ?? 0), y: y(at) });
    }
  }
  return places;
}
