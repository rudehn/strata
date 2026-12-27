// The preview of an arrangement: places laid over the saved ones, which nothing is written from before "Keep".
import { placesOf } from "@strata/core";
import type { Graph, LayerId, LayerView, Point, Proposal } from "@strata/core";
import { layoutInput } from "@strata/layout";
import type { LayoutInput, LayoutKind, Places } from "@strata/layout";
import type { Viewport } from "@xyflow/react";
import { boxesOf } from "../canvas/elements.ts";

export interface Arranging {
  kind: LayoutKind;
  /** What is on screen, the layout it is of and what it was worked out from. Null until the first is there. */
  shown: { kind: LayoutKind; places: Places; input: LayoutInput } | null;
  failed: boolean;
  /** How it was before, for Cancel. */
  before: { viewport: Viewport; focus: Element | null };
}

/** The view with its cards where the preview has them. The same view without one. */
export function previewed(view: LayerView, places: Places | undefined): LayerView {
  if (!places) return view;
  const nodes = view.nodes.map((node) => {
    const at = places.get(node.id);
    return at ? { ...node, x: at.x, y: at.y } : node;
  });
  return { ...view, nodes };
}

/** Why this layer cannot be arranged, or null. */
export function cannotArrange(graph: Pick<Graph, "nodes">, layer: LayerId, proposal: Proposal | null): string | null {
  if (layer !== null && !graph.nodes.has(layer)) return "This layer is only proposed";
  if (proposal) return "Accept or discard the proposal first";
  let cards = 0;
  for (const { parentId } of graph.nodes.values()) {
    if (parentId === layer && ++cards === 2) return null;
  }
  return "This layer has fewer than two cards";
}

/**
 * What a layout of this view goes by, taken from its cards where they are saved.
 * @param places Where the cards without a place of their own are drawn, which is added to for those not drawn before.
 */
export function inputOf(view: LayerView, places: Map<string, Point>): LayoutInput {
  return layoutInput(view, boxesOf(view.nodes, placesOf(view.nodes, places)));
}

/** Whether what is shown is the layout that is chosen, of the layer as it is now, and so can be kept. */
export const canKeep = ({ kind, shown }: Arranging, now: LayoutInput) =>
  shown?.kind === kind && sameInput(shown.input, now);

// All lists of an input are in one order, so that the same is written the same way.
export const sameInput = (a: LayoutInput, b: LayoutInput) => JSON.stringify(a) === JSON.stringify(b);
