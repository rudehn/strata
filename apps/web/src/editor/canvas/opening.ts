// How a model is first shown.
import { getNodesBounds, getViewportForBounds } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import { FIT } from "./commands.ts";
import { MIN_ZOOM } from "./elements.ts";
import type { CardNode } from "./elements.ts";

export interface Size {
  width: number;
  height: number;
  /** How much of the top something lies over. */
  covered?: number;
}

// A phone would have to shrink most models past reading to get all of one in.
const PHONE = "(max-width: 40rem)";
const PHONE_PADDING = "5%";
/** The smallest zoom at which names can still be read. */
export const READABLE = 0.35;
// The zoom to start at when all will not fit a phone.
const CLOSE = 0.6;
const MARGIN = 16;

/**
 * All of the model. On a phone, where that would make it unreadable, its top left at a size that can be read, so that
 * nothing is cut off on both sides. It is worked out before the model is drawn, so that it is drawn once.
 */
export function openingViewport(nodes: CardNode[], { width, height, covered = 0 }: Size): Viewport {
  if (covered > 0) {
    const below = openingViewport(nodes, { width, height: height - covered });
    return { ...below, y: below.y + covered };
  }
  if (nodes.length === 0 || width === 0) return { x: 0, y: 0, zoom: 1 };
  const bounds = getNodesBounds(nodes);
  const phone = window.matchMedia?.(PHONE).matches;
  const padding = phone ? PHONE_PADDING : FIT.padding;
  const whole = getViewportForBounds(bounds, width, height, MIN_ZOOM, FIT.maxZoom, padding);
  if (!phone || whole.zoom >= READABLE) return whole;
  // From what is inside: the stand-ins to its left are what is outside, and can be panned to.
  const inside = nodes.filter(({ type }) => type === "card");
  const left = inside.length > 0 ? getNodesBounds(inside).x : bounds.x;
  const tall = bounds.height * CLOSE;
  return {
    zoom: CLOSE,
    x: MARGIN - left * CLOSE,
    y: (tall < height - MARGIN * 2 ? (height - tall) / 2 : MARGIN) - bounds.y * CLOSE,
  };
}
