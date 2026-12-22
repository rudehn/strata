// How a model is first shown.
import { getNodesBounds, getViewportForBounds } from "@xyflow/react";
import type { ReactFlowInstance } from "@xyflow/react";
import { useState } from "react";
import { FIT } from "./commands.ts";
import type { CardNode, LineEdge } from "./elements.ts";

// A phone would have to shrink most models past reading to get all of one in.
const PHONE = "(max-width: 40rem)";
const PHONE_PADDING = "5%";
// The least that leaves names readable enough to find the way, and the zoom to start at when all will not fit.
const SMALLEST = 0.35;
const CLOSE = 0.6;
const MARGIN = 16;

/**
 * All of the model. On a phone, where that would make it unreadable, its top left at a size that can be read, so that
 * nothing is cut off on both sides.
 */
export function useOpening(nodes: CardNode[]) {
  const [opening] = useState(() => {
    if (!window.matchMedia?.(PHONE).matches) return { fitView: true, fitViewOptions: FIT };
    return {
      onInit(flow: ReactFlowInstance<CardNode, LineEdge>) {
        const canvas = document.querySelector<HTMLElement>(".react-flow");
        if (!canvas || nodes.length === 0) return;
        const bounds = getNodesBounds(nodes);
        const { clientWidth: width, clientHeight: height } = canvas;
        const whole = getViewportForBounds(bounds, width, height, 0.01, FIT.maxZoom, PHONE_PADDING);
        if (whole.zoom >= SMALLEST) return void flow.setViewport(whole);
        const tall = bounds.height * CLOSE;
        void flow.setViewport({
          zoom: CLOSE,
          x: MARGIN - bounds.x * CLOSE,
          y: (tall < height - MARGIN * 2 ? (height - tall) / 2 : MARGIN) - bounds.y * CLOSE,
        });
      },
    };
  });
  return opening;
}
