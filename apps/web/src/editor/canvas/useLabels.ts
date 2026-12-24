import { useViewportStore } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import { useEffect, useMemo, useState } from "react";
import type { Point } from "../actions.ts";
import type { Rect } from "./edgePaths.ts";
import type { LineEdge } from "./elements.ts";
import { hasLabelFont, Labeller, loadLabelFont } from "./labels.ts";
import type { Label, Named } from "./labels.ts";
import { READABLE } from "./opening.ts";
import type { Size } from "./opening.ts";

// The view is followed in steps this big, so that panning asks for names now and then, not at every move.
const STEP = 256;

function namedOf({ id, source, target, data }: LineEdge): Named {
  const { words, offset } = data!;
  // Where there is nothing but where the line ends, that is the first row, in its own smaller text.
  const { main, ends, named } = words;
  const rows = main ? { name: main, ends, small: false } : { name: ends, ends: "", small: ends !== "" };
  return { id, sourceId: source, targetId: target, ...rows, named, offset };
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
      edge.data!.words === other.data!.words
    );
  });

/** What is in view, in steps of the model's coordinates, or "far" where no name could be read. */
function inView({ x, y, zoom }: Viewport, { width, height }: Size): string {
  if (zoom < READABLE) return "far";
  const step = (value: number, round: (value: number) => number) => round(value / zoom / STEP);
  return [step(-x, Math.floor), step(-y, Math.floor), step(width - x, Math.ceil), step(height - y, Math.ceil)].join();
}

function viewOf(key: string): Rect | null {
  if (key === "far") return null;
  const [left, top, right, bottom] = key.split(",").map((value) => Number(value) * STEP) as [number, number, number, number];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Where each edge's name goes. Names are placed as their lines come into view, and after a change only those near it
 * are placed again, so that one costs much the same in a big model as in a small one. Nodes being moved are followed,
 * and their names stay where they are when let go.
 * @param settled Where each card is when nothing is being moved.
 * @param opening How the model is first shown, until React Flow can say what is in view.
 */
export function useLabels(
  lines: LineEdge[],
  settled: ReadonlyMap<string, Rect>,
  moving: ReadonlyMap<string, Point>,
  opening: { viewport: Viewport; size: Size },
): ReadonlyMap<string, Label> {
  // Names measured before their font came were measured in another, so are all placed again.
  const [font, setFont] = useState(hasLabelFont);
  useEffect(() => {
    if (!font) void loadLabelFont().then(() => setFont(true));
  }, [font]);
  const labeller = useMemo(() => ({ font, of: new Labeller() }), [font]);

  const key = useViewportStore(({ transform: [x, y, zoom], width, height }) =>
    width === 0 ? inView(opening.viewport, opening.size) : inView({ x, y, zoom }, { width, height }),
  );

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
  return useMemo(() => labeller.of.update(boxes, named.edges, viewOf(key)), [labeller, boxes, named, key]);
}
