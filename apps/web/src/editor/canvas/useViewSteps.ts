// What is on screen, for what is worked out only there.
import { useViewportStore } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import type { Rect } from "./edgePaths.ts";
import { READABLE } from "./opening.ts";
import type { Size } from "./opening.ts";

// The view is followed in steps this big, so that panning asks for work now and then, not at every move.
const STEP = 256;

export interface Opening {
  /** How the model is first shown, until React Flow can say what is in view. */
  viewport: Viewport;
  size: Size;
}

function inSteps({ x, y, zoom }: Viewport, { width, height }: Size): string {
  const step = (value: number, round: (value: number) => number) => round(value / zoom / STEP);
  return [step(-x, Math.floor), step(-y, Math.floor), step(width - x, Math.ceil), step(height - y, Math.ceil)].join();
}

/** The view in steps of the model's coordinates, as a key that changes only from step to step. */
export function useViewSteps(opening: Opening): { steps: string; readable: boolean } {
  const steps = useViewportStore(({ transform: [x, y, zoom], width, height }) =>
    width === 0 ? inSteps(opening.viewport, opening.size) : inSteps({ x, y, zoom }, { width, height }),
  );
  // Too far out for any name to be read.
  const readable = useViewportStore(
    ({ transform: [, , zoom], width }) => (width === 0 ? opening.viewport.zoom : zoom) >= READABLE,
  );
  return { steps, readable };
}

/** The part of the model the key is for, and `margin` steps round it. */
export function rectOfSteps(key: string, margin = 0): Rect {
  const [left, top, right, bottom] = key.split(",").map(Number) as [number, number, number, number];
  return {
    x: (left - margin) * STEP,
    y: (top - margin) * STEP,
    width: (right - left + margin * 2) * STEP,
    height: (bottom - top + margin * 2) * STEP,
  };
}
