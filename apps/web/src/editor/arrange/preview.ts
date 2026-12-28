// The preview of an arrangement: places laid over the saved ones, which nothing is written from before "Keep".
import { placesOf } from "@strata/core";
import { rowsOf } from "@strata/core/drawing";
import type { Graph, LayerId, LayerView, Point, Proposal } from "@strata/core";
import { layoutInput } from "@strata/layout";
import type { LayoutInput, LayoutKind, Places } from "@strata/layout";
import type { Viewport } from "@xyflow/react";
import { boxesOf } from "../canvas/elements.ts";
import { lineWords } from "../canvas/lineWords.ts";

export interface Arranging {
  kind: LayoutKind;
  /**
   * How many times a layout has been chosen since the preview started, by the person or in place of one that is no longer
   * offered. The view is fitted to what is shown only after a choice, not when the same one is worked out again.
   */
  asked: number;
  /** How many times the chosen layout stopped being offered, and Suggested took its place. */
  replaced: number;
  /**
   * What is on screen, the layout it is of, what it was worked out from and the choice it answered. Null until the first
   * is there.
   */
  shown: { kind: LayoutKind; places: Places; input: LayoutInput; asked: number } | null;
  /** Whether the layout could not be worked out, and if so whether the engine has now failed more than once in a row. */
  failed: false | "once" | "again";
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

/**
 * The view to keep of a layer. A preview's is not to be kept: while there is one, or the view is still on its way back
 * from it, the one from before it is.
 */
export const keptViewport = (
  { arranging, returning }: { arranging: Arranging | null; returning: Viewport | null },
  flow: { getViewport(): Viewport },
): Viewport => arranging?.before.viewport ?? returning ?? flow.getViewport();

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
 * @param graph The model the view is of, which what the lines say is read from.
 * @param places Where the cards without a place of their own are drawn, which is added to for those not drawn before.
 */
export function inputOf(graph: Graph, view: LayerView, places: Map<string, Point>): LayoutInput {
  return layoutInput(view, boxesOf(view.nodes, placesOf(view.nodes, places)), (line) => {
    const { main, ends, named } = lineWords(graph, line, view.more);
    return rowsOf(main, ends, named);
  });
}

/** Whether what is shown is the layout that is chosen, of the layer as it is now, and so can be kept. */
export const canKeep = ({ kind, shown }: Arranging, now: LayoutInput) =>
  shown?.kind === kind && sameInput(shown.input, now);

// All lists of an input are in one order, so that the same is written the same way.
export const sameInput = (a: LayoutInput, b: LayoutInput) => JSON.stringify(a) === JSON.stringify(b);
