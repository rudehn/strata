// What a layout goes by: plain data, taken from what the canvas draws of a layer.
import { snap } from "@strata/core";
import type { LayerLine, LayerView, Point, Rect, Side } from "@strata/core";
import type { LineEnds, Rows } from "@strata/core/drawing";

export type LayoutKind = "suggested" | "right" | "radial" | "force" | "grid";

export interface Card {
  id: string;
  type: string;
  name: string;
  width: number;
  height: number;
}

export interface Line extends LineEnds {
  /** What it says on the canvas, or absent where it says nothing. */
  says?: Rows;
}

/** Plain data, for a worker, and in one order whatever the view's was: all lists are by id. */
export interface LayoutInput {
  cards: Card[];
  /** Without those from a card to itself. */
  lines: Line[];
  outside: { id: string; side: Side; name: string }[];
  /** The top left of the arrangement there is, which the new one keeps, on the grid. */
  corner: Point;
}

/** Where each card of a layer goes, by its id. Outside cards find their own places beside them. */
export type Places = ReadonlyMap<string, Point>;

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

/**
 * @param boxes Where the nodes of the layer are.
 * @param says What the canvas writes on a line.
 */
export function layoutInput(
  view: LayerView,
  boxes: ReadonlyMap<string, Rect>,
  says: (line: LayerLine) => Rows,
): LayoutInput {
  const standing = view.nodes.map(({ id }) => boxes.get(id)!);
  const cards = view.nodes.map(({ id, type, name }) => {
    const { width, height } = boxes.get(id)!;
    return { id, type, name, width, height };
  });
  const lines = view.lines
    .filter(({ sourceId, targetId }) => sourceId !== targetId)
    .map((line): Line => {
      const { id, sourceId, targetId } = line;
      const rows = says(line);
      return rows.name === "" ? { id, sourceId, targetId } : { id, sourceId, targetId, says: rows };
    });
  // The card for the rest has no name, and needs none: it is always the last of its column.
  const outside = [...view.standIns, ...view.more.map(({ id }) => ({ id, name: "" }))].map(({ id, name }) => ({
    id,
    side: view.sideOf.get(id)!,
    name,
  }));
  // With 0 added, as a place just short of 0 snaps to -0, which is not the same to all that compare places.
  const least = (values: number[]) => (values.length === 0 ? 0 : snap(Math.min(...values)) + 0);
  return {
    cards: cards.sort(byId),
    lines: lines.sort(byId),
    outside: outside.sort(byId),
    corner: { x: least(standing.map(({ x }) => x)), y: least(standing.map(({ y }) => y)) },
  };
}

/** Why a layout is not to be had, or null. */
export function unavailable({ cards, lines }: LayoutInput, kind: LayoutKind): string | null {
  if (kind === "right") return lines.length === 0 ? "There are no connections in this layer" : null;
  if (kind !== "radial" && kind !== "force") return null;
  const inner = new Set(cards.map(({ id }) => id));
  const between = lines.some(({ sourceId, targetId }) => inner.has(sourceId) && inner.has(targetId));
  return between ? null : "There are no connections between the cards of this layer";
}
