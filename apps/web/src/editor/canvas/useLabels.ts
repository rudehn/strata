import type { Graph } from "@strata/core";
import { useEffect, useMemo, useState } from "react";
import type { Point } from "../actions.ts";
import type { Rect } from "./edgePaths.ts";
import { positionOf, shown } from "./elements.ts";
import type { LineEdge } from "./elements.ts";
import { loadLabelFont, placeLabels } from "./labels.ts";
import type { Label, Named } from "./labels.ts";

const namedOf = ({ id, source, target, data }: LineEdge): Named => ({
  id,
  sourceId: source,
  targetId: target,
  name: data!.name,
  offset: data!.offset,
});

/**
 * Where each edge's name goes. Placing them all takes a while in a big model, so it is done when the model changes,
 * not when the selection does. While nodes are being moved, only the names on their edges are placed again, and the
 * rest stay where they are.
 */
export function useLabels(
  graph: Graph,
  lines: LineEdge[],
  places: ReadonlyMap<string, Point>,
  moving: ReadonlyMap<string, Point>,
): ReadonlyMap<string, Label> {
  // Set once the names can be measured properly, which places them again.
  const [font, setFont] = useState(false);
  useEffect(() => {
    void loadLabelFont().then(() => setFont(true));
  }, []);

  const settled = useMemo(() => {
    const boxes = new Map<string, Rect>(
      shown(graph).map((node) => {
        const { width, height } = node;
        return [node.id, { ...positionOf(node, places), width, height }];
      }),
    );
    return { boxes, font };
  }, [graph, places, font]);
  // Selecting makes new edge objects that say the same, so the names are only asked for when the model changes.
  const [named, setNamed] = useState(() => ({ graph, edges: lines.map(namedOf) }));
  if (named.graph !== graph) setNamed({ graph, edges: lines.map(namedOf) });
  const all = useMemo(() => placeLabels(settled.boxes, named.edges), [settled, named]);

  return useMemo(() => {
    if (moving.size === 0) return all;
    const boxes = new Map(settled.boxes);
    for (const [id, position] of moving) {
      const box = boxes.get(id);
      if (box) boxes.set(id, { ...box, ...position });
    }
    const theirs = named.edges.filter(({ sourceId, targetId }) => moving.has(sourceId) || moving.has(targetId));
    return new Map([...all, ...placeLabels(boxes, theirs)]);
  }, [all, settled, named, moving]);
}
