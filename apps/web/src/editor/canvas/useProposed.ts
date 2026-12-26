// What an open proposal adds to the drawing of a layer, all of it worked out here. Without one the canvas is given what
// it had. Nothing here goes by where the pointer is, so that a drag works none of it out again.
import type { Graph, LayerId, LayerView, Point, Rect } from "@strata/core";
import { useMemo } from "react";
import { proposedOf, useProposal } from "../proposals.ts";
import { useEditor } from "./ui.ts";
import { drawnOver, NOTHING, overlayOf } from "./proposed.ts";

export function useProposed(graph: Graph, view: LayerView, layer: LayerId, places: ReadonlyMap<string, Point>, boxes: ReadonlyMap<string, Rect>, hidden: ReadonlySet<string>) {
  const { modelId } = useEditor();
  const proposed = proposedOf(graph, useProposal(modelId));
  const overlay = overlayOf(graph, proposed, layer, places);
  const drawn = useMemo(
    () => (overlay === NOTHING ? undefined : drawnOver(overlay, view, boxes, hidden)),
    [overlay, view, boxes, hidden],
  );
  const allBoxes = useMemo(
    () => (drawn ? new Map([...boxes, ...drawn.cards.map(({ id, box, kind }) => [id, kind === "outside" ? { ...box, round: true } : box] as const)]) : boxes),
    [boxes, drawn],
  );
  return { proposed, overlay, drawn, allBoxes };
}
