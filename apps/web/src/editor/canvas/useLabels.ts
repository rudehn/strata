import type { Point, Rect } from "@strata/core";
import { useEffect, useMemo, useState } from "react";
import { Labeller } from "@strata/core/drawing";
import type { Label, Named, Routes } from "@strata/core/drawing";
import type { LineEdge } from "./elements.ts";
import { hasLabelFont, loadLabelFont, measureLabel } from "./labelFont.ts";
import { rectOfArea, useViewArea } from "./useViewArea.ts";
import type { Opening } from "./useViewArea.ts";

function namedOf({ id, source, target, data }: LineEdge): Named {
  const { words, offset, mark } = data!;
  // Where there is nothing but where the line ends, that is the first row, in its own smaller text.
  const { main, ends, named } = words;
  const rows = main ? { name: main, ends, small: false } : { name: ends, ends: "", small: ends !== "" };
  // A marked line has its place for the sign, as a named one does.
  return { id, sourceId: source, targetId: target, ...rows, named: named || mark !== undefined, offset, sign: mark !== undefined };
}

/** Whether the labeller would be told the same of both, which selecting leaves so. */
const sameToPlace = (a: readonly LineEdge[], b: readonly LineEdge[]) =>
  a.length === b.length &&
  a.every((edge, index) => {
    const other = b[index]!;
    return (
      edge.id === other.id &&
      edge.source === other.source &&
      edge.target === other.target &&
      edge.data!.offset === other.data!.offset &&
      edge.data!.words === other.data!.words &&
      edge.data!.mark === other.data!.mark
    );
  });

/**
 * Where each edge's name goes. Names are placed as their lines come into view, and after a change only those near it
 * are placed again, so that one costs much the same in a big model as in a small one. Nodes being moved are followed,
 * and their names stay where they are when let go.
 * @param settled Where each card is when nothing is being moved.
 * @param routes How lines get past cards, which names follow.
 */
export function useLabels(
  lines: LineEdge[],
  settled: ReadonlyMap<string, Rect>,
  moving: ReadonlyMap<string, Point>,
  opening: Opening,
  routes: Routes,
): ReadonlyMap<string, Label> {
  // Names measured before their font came were measured in another, so are all placed again.
  const [font, setFont] = useState(hasLabelFont);
  useEffect(() => {
    if (!font) void loadLabelFont().then(() => setFont(true));
  }, [font]);
  const labeller = useMemo(() => ({ font, of: new Labeller(measureLabel) }), [font]);

  const { area, readable } = useViewArea(
    opening,
    (next, was) =>
      next.readable !== was.readable || (next.readable && next.area !== null && labeller.of.wants(rectOfArea(next.area))),
  );
  // The same all the while no name can be read, however the view goes.
  const view = readable ? area : null;

  const boxes = useMemo(() => {
    if (moving.size === 0) return settled;
    const moved = new Map(settled);
    for (const [id, position] of moving) {
      const box = moved.get(id);
      if (box) moved.set(id, { ...box, ...position });
    }
    return moved;
  }, [settled, moving]);
  // Selecting makes new edge objects that say the same, so the names are only asked for when what is to be placed
  // changes: the lines, or what one says, as after a node deeper down is renamed.
  const [named, setNamed] = useState(() => ({ of: lines, edges: lines.map(namedOf) }));
  if (named.of !== lines) setNamed({ of: lines, edges: sameToPlace(named.of, lines) ? named.edges : lines.map(namedOf) });

  // Asked again with the same, the labeller gives the same, so this holds however often it is worked out.
  return useMemo(
    () => labeller.of.update(boxes, named.edges, view === null ? null : rectOfArea(view), routes),
    [labeller, boxes, named, view, routes],
  );
}
