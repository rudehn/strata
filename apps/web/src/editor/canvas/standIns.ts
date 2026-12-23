// Where the cards for what is outside a layer stand: in a column on each side of what is inside it.
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { LayerView } from "@strata/core";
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
 * A stand-in whose connections all lead into the layer goes on the left, any other on the right. Each column is ordered
 * by the middle height of what its connections reach, and each card is level with that where there is room, those that
 * would overlap being centred together on it.
 * @param boxes Where the nodes of the layer are.
 */
export function placeStandIns(view: LayerView, boxes: ReadonlyMap<string, Rect>): ReadonlyMap<string, Point> {
  const reached = new Map<string, { heights: number; lines: number; leadsIn: boolean }>(
    view.standIns.map(({ id }) => [id, { heights: 0, lines: 0, leadsIn: true }]),
  );
  for (const { sourceId, targetId } of view.lines) {
    for (const [standIn, other] of [[sourceId, targetId], [targetId, sourceId]] as const) {
      const found = reached.get(standIn);
      const box = boxes.get(other);
      if (!found || !box) continue;
      found.heights += box.y + box.height / 2;
      found.lines += 1;
      found.leadsIn &&= standIn === sourceId;
    }
  }

  let left = Infinity;
  let right = -Infinity;
  for (const { x, width } of boxes.values()) {
    left = Math.min(left, x);
    right = Math.max(right, x + width);
  }
  const snap = (value: number) => Math.round(value / SNAP) * SNAP;
  const columns = [
    { leadsIn: true, x: Math.floor((left - BESIDE - STAND_IN.width) / SNAP) * SNAP },
    { leadsIn: false, x: Math.ceil((right + BESIDE) / SNAP) * SNAP },
  ];
  const names = new Map(view.standIns.map((node) => [node.id, nameOf(node)]));
  const places = new Map<string, Point>();
  for (const { leadsIn, x } of columns) {
    const column = [...reached]
      .filter(([, found]) => found.lines > 0 && found.leadsIn === leadsIn)
      .map(([id, { heights, lines }]) => ({ id, name: names.get(id)!, middle: heights / lines }))
      .sort((a, b) => a.middle - b.middle || compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1));
    let next = 0;
    for (const { top, count } of stacked(column.map(({ middle }) => middle - STAND_IN.height / 2))) {
      for (let at = 0; at < count; at++) places.set(column[next++]!.id, { x, y: snap(top) + at * STEP });
    }
  }
  return places;
}
