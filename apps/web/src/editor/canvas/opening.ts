// How a layer is first shown.
import { getNodesBounds, getViewportForBounds } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import { MIN_ZOOM } from "./elements.ts";
import type { CardNode } from "./elements.ts";
import { FIT } from "./fit.ts";

export interface Size {
  width: number;
  height: number;
  /** How much of the top something lies over. */
  covered?: number;
  /** And how much of the bottom. */
  under?: number;
}

/** The smallest zoom at which names can still be read. */
export const READABLE = 0.5;
// The zoom to start at when what is inside will not all fit readably.
const CLOSE = 0.75;

/** The card nearest the middle of them all; of those as near, the upper and then the left one. */
function middleOf(nodes: CardNode[]): CardNode {
  const bounds = getNodesBounds(nodes);
  const [x, y] = [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
  const far = ({ position, width = 0, height = 0 }: CardNode) =>
    Math.hypot(position.x + width / 2 - x, position.y + height / 2 - y);
  return nodes.reduce((best, node) => {
    const nearer =
      far(node) - far(best) || node.position.y - best.position.y || node.position.x - best.position.x || (node.id < best.id ? -1 : 1);
    return nearer < 0 ? node : best;
  });
}

/**
 * All of the layer, if its names can then be read; or else all that is inside it; or else a card in the middle of that,
 * at a readable size. It is worked out before the layer is drawn, so that it is drawn once.
 */
export function openingViewport(nodes: CardNode[], { width, height, covered = 0, under = 0 }: Size): Viewport {
  const room = height - covered - under;
  const below = ({ x, y, zoom }: Viewport): Viewport => ({ x, y: y + covered, zoom });
  if (nodes.length === 0 || width === 0) return below({ x: 0, y: 0, zoom: 1 });
  const fitted = (some: CardNode[]) => getViewportForBounds(getNodesBounds(some), width, room, MIN_ZOOM, FIT.maxZoom, FIT.padding);
  const whole = fitted(nodes);
  if (whole.zoom >= READABLE) return below(whole);
  // What stands in for the outside can be panned to.
  const inside = nodes.filter(({ type, data }) => type === "card" || (type === "ghost" && data.ghost!.kind !== "outside"));
  if (inside.length === 0) return below(whole);
  const within = fitted(inside);
  if (within.zoom >= READABLE) return below(within);
  const { position, width: wide = 0, height: tall = 0 } = middleOf(inside);
  return below({
    zoom: CLOSE,
    x: width / 2 - (position.x + wide / 2) * CLOSE,
    y: room / 2 - (position.y + tall / 2) * CLOSE,
  });
}
