import type { Graph } from "@strata/core";
import { useViewportStore } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import { useEffect, useMemo, useState } from "react";
import type { Point } from "../actions.ts";
import type { Rect } from "./edgePaths.ts";
import { positionOf, shown } from "./elements.ts";
import type { LineEdge } from "./elements.ts";
import { hasLabelFont, Labeller, loadLabelFont } from "./labels.ts";
import type { Label, Named } from "./labels.ts";
import { READABLE } from "./opening.ts";
import type { Size } from "./opening.ts";

// The view is followed in steps this big, so that panning asks for names now and then, not at every move.
const STEP = 256;

const namedOf = ({ id, source, target, data }: LineEdge): Named => ({
  id,
  sourceId: source,
  targetId: target,
  name: data!.name,
  offset: data!.offset,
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
 * @param opening How the model is first shown, until React Flow can say what is in view.
 */
export function useLabels(
  graph: Graph,
  lines: LineEdge[],
  places: ReadonlyMap<string, Point>,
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

  const settled = useMemo(
    () =>
      new Map<string, Rect>(
        shown(graph).map((node) => {
          const { width, height } = node;
          return [node.id, { ...positionOf(node, places), width, height }];
        }),
      ),
    [graph, places],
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
  // Selecting makes new edge objects that say the same, so the names are only asked for when the edges change.
  const [named, setNamed] = useState(() => ({ of: graph.edges, edges: lines.map(namedOf) }));
  if (named.of !== graph.edges) setNamed({ of: graph.edges, edges: lines.map(namedOf) });

  // Asked again with the same, the labeller gives the same, so this holds however often it is worked out.
  return useMemo(() => labeller.of.update(boxes, named.edges, viewOf(key)), [labeller, boxes, named, key]);
}
