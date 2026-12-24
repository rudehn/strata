// What is on screen, for what is worked out only there.
import { useReactFlowStoreApi } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Rect } from "./edgePaths.ts";
import { READABLE } from "./opening.ts";
import type { Size } from "./opening.ts";

// The view is followed in steps this big, in the model's pixels, doubled as it is zoomed out until a step is a fair
// part of the screen: so that a pan goes through about as few of them at every zoom.
const STEP = 256;
const FAIR = 128;

export interface Opening {
  /** How the model is first shown, until React Flow can say what is in view. */
  viewport: Viewport;
  /** Of no size until the room there is has been measured. */
  size: Size;
}

export interface View {
  /** The part of the model on screen and somewhat more, as text that changes only from step to step. */
  steps: string | null;
  /** Whether it is close enough for names to be read. */
  readable: boolean;
}

export function stepsOf({ x, y, zoom }: Viewport, { width, height }: Size): string | null {
  if (width === 0 || height === 0) return null;
  let step = STEP;
  while (step * zoom < FAIR) step *= 2;
  const at = (value: number, round: (value: number) => number) => round(value / zoom / step) * step;
  return [at(-x, Math.floor), at(-y, Math.floor), at(width - x, Math.ceil), at(height - y, Math.ceil)].join();
}

/** The part of the model the steps are for, and `margin` of its pixels round it. */
export function rectOfSteps(steps: string, margin = 0): Rect {
  const [left, top, right, bottom] = steps.split(",").map(Number) as [number, number, number, number];
  return { x: left - margin, y: top - margin, width: right - left + margin * 2, height: bottom - top + margin * 2 };
}

/**
 * The view, for one that works something out from it. A pan or zoom renders again only when it is `due`: when there is
 * something to do for the view come to.
 * @param due Asked of a view unlike the one last rendered, which is `was`.
 */
export function useViewSteps(opening: Opening, due: (next: View, was: View) => boolean): View {
  const { viewportStore } = useReactFlowStoreApi();
  const read = (): View => {
    const { transform: [x, y, zoom], width, height } = viewportStore.getState();
    const [viewport, size] = width === 0 ? [opening.viewport, opening.size] : [{ x, y, zoom }, { width, height }];
    return { steps: stepsOf(viewport, size), readable: viewport.zoom >= READABLE };
  };
  const view = read();

  const [, setTurn] = useState(0);
  const latest = useRef({ view, read, due });
  useLayoutEffect(() => {
    latest.current = { view, read, due };
  });
  useEffect(() => {
    const look = () => {
      const { view: was, read, due } = latest.current;
      const next = read();
      if ((next.steps !== was.steps || next.readable !== was.readable) && due(next, was)) setTurn((turn) => turn + 1);
    };
    const stop = viewportStore.subscribe(look);
    // It may have changed since it was rendered.
    look();
    return stop;
  }, [viewportStore]);
  return view;
}
