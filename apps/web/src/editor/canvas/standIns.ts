// Where the cards for what is outside a layer stand: in a column on each side of what is inside it, which bows out
// where its lines would be steep.
import { DEFAULT_NODE_SIZE, isMore } from "@strata/core";
import type { LayerView, Side } from "@strata/core";
import { nameOf } from "../actions.ts";
import type { Point } from "../actions.ts";
import { compareNames } from "../../lib/order.ts";
import type { Rect } from "./edgePaths.ts";
import { SNAP } from "./places.ts";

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
 * How far further out than its column each card of a run stands, from the top down, when the lines from a straight one
 * would run over its cards. It bows out in an arc about a point level with its middle, as far from its end cards as the
 * contents are: the lines to there run along the arc's radii, so they pass between the cards instead of over them.
 */
function bow(count: number): number[] {
  const half = ((count - 1) * STEP) / 2;
  return Array.from({ length: count }, (_, at) => Math.sqrt(REACH ** 2 + half ** 2 - (at * STEP - half) ** 2) - REACH);
}

/**
 * Where the runs of a column start. Each card would stand at its own `wanted` top; those that would overlap stand
 * together as one run, centred on what they want between them.
 * @param wanted In ascending order.
 */
function stacked(wanted: readonly number[]): { top: number; count: number }[] {
  const runs: { top: number; count: number }[] = [];
  for (const top of wanted) {
    let run = { top, count: 1 };
    for (let above = runs.at(-1); above && above.top + above.count * STEP > run.top; above = runs.at(-1)) {
      runs.pop();
      const count = above.count + run.count;
      run = { top: (above.top * above.count + (run.top - above.count * STEP) * run.count) / count, count };
    }
    runs.push(run);
  }
  return runs;
}

/**
 * The cards for what is outside stand in a column on the side the view gives each. A column is ordered by the middle
 * height of what its connections reach, and each card is level with that where there is room, those that would overlap
 * being centred together on it. The card for what is left out is the last of its column. Where lines would be steep,
 * the middle of a run bows further out.
 * @param boxes Where the nodes of the layer are.
 */
export function placeStandIns(view: LayerView, boxes: ReadonlyMap<string, Rect>): ReadonlyMap<string, Point> {
  const reached = new Map<string, { heights: number; lines: number; to: Set<string> }>(
    [...view.sideOf.keys()].map((id) => [id, { heights: 0, lines: 0, to: new Set<string>() }]),
  );
  for (const { sourceId, targetId } of view.lines) {
    for (const [standIn, other] of [[sourceId, targetId], [targetId, sourceId]] as const) {
      const found = reached.get(standIn);
      const box = boxes.get(other);
      if (!found || !box) continue;
      found.heights += box.y + box.height / 2;
      found.lines += 1;
      found.to.add(other);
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
  const names = new Map(view.standIns.map((node) => [node.id, nameOf(node)]));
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
      }))
      .sort(
        (a, b) =>
          Number(a.last) - Number(b.last) ||
          a.middle - b.middle ||
          compareNames(a.name, b.name) ||
          (a.id < b.id ? -1 : 1),
      );
    // Stacking wants them in ascending order, which the last one need not be by what it reaches.
    const [before, final] = [column.at(-2), column.at(-1)];
    if (final?.last && before) final.middle = Math.max(final.middle, before.middle);
    let next = 0;
    for (const { top, count } of stacked(column.map(({ middle }) => middle - STAND_IN.height / 2))) {
      const run = column.slice(next, (next += count));
      const y = (at: number) => snap(top) + at * STEP;
      const steep = run.some(
        ({ middle, paired }, at) => Math.abs(y(at) + STAND_IN.height / 2 - middle) > (paired ? STEEPEST_PAIRED : STEEPEST),
      );
      const further = steep ? bow(count) : [];
      for (const [at, { id }] of run.entries()) places.set(id, { x: x + out * snap(further[at] ?? 0), y: y(at) });
    }
  }
  return places;
}
