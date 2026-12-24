// What is on screen, for what is worked out only there.
import { useReactFlowStoreApi } from "@xyflow/react";
import type { Viewport } from "@xyflow/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Rect } from "./edgePaths.ts";
import { READABLE } from "./opening.ts";
import type { Size } from "./opening.ts";

export interface Opening {
  /** How the model is first shown, until React Flow can say what is in view. */
  viewport: Viewport;
  /** Of no size until the room there is has been measured. */
  size: Size;
}

export interface View {
  /** The part of the model on screen and somewhat more, as text that stays the same while that holds the screen. */
  area: string | null;
  /** Whether it is close enough for names to be read. */
  readable: boolean;
}

// How much is drawn round what is on screen, in the screen's pixels, before a pan asks for more.
const ROUND = 96;

/**
 * The part of the model on screen and ROUND about it. It stays as it was for as long as it holds what is on screen, so
 * that a pan to and fro asks for nothing, and is not far larger than it need be, as after zooming in.
 */
export function areaOf({ x, y, zoom }: Viewport, { width, height }: Size, last: string | null): string | null {
  if (width === 0 || height === 0) return null;
  const seen = [-x / zoom, -y / zoom, (width - x) / zoom, (height - y) / zoom] as const;
  const round = ROUND / zoom;
  if (last !== null) {
    const [left, top, right, bottom] = last.split(",").map(Number) as [number, number, number, number];
    const holds = left <= seen[0] && top <= seen[1] && right >= seen[2] && bottom >= seen[3];
    const wanted = (seen[2] - seen[0] + round * 2) * (seen[3] - seen[1] + round * 2);
    if (holds && (right - left) * (bottom - top) <= wanted * 2) return last;
  }
  return [Math.floor(seen[0] - round), Math.floor(seen[1] - round), Math.ceil(seen[2] + round), Math.ceil(seen[3] + round)].join();
}

/** The part of the model an area is, and `margin` of its pixels round it. */
export function rectOfArea(area: string, margin = 0): Rect {
  const [left, top, right, bottom] = area.split(",").map(Number) as [number, number, number, number];
  return { x: left - margin, y: top - margin, width: right - left + margin * 2, height: bottom - top + margin * 2 };
}

/**
 * The view, for one that works something out from it. A pan or zoom renders again only when it is `due`: when there is
 * something to do for the view come to.
 * @param due Asked of a view unlike the one last rendered, which is `was`.
 */
export function useViewArea(opening: Opening, due: (next: View, was: View) => boolean): View {
  const { viewportStore } = useReactFlowStoreApi();
  const [area, setArea] = useState<string | null>(null);
  const read = (): View => {
    const { transform: [x, y, zoom], width, height } = viewportStore.getState();
    const [viewport, size] = width === 0 ? [opening.viewport, opening.size] : [{ x, y, zoom }, { width, height }];
    return { area: areaOf(viewport, size, area), readable: viewport.zoom >= READABLE };
  };
  const view = read();
  if (view.area !== area) setArea(view.area);

  const [, setTurn] = useState(0);
  const latest = useRef({ view, read, due });
  useLayoutEffect(() => {
    latest.current = { view, read, due };
  });
  useEffect(() => {
    const look = () => {
      const { view: was, read, due } = latest.current;
      const next = read();
      if ((next.area !== was.area || next.readable !== was.readable) && due(next, was)) setTurn((turn) => turn + 1);
    };
    const stop = viewportStore.subscribe(look);
    // It may have changed since it was rendered.
    look();
    return stop;
  }, [viewportStore]);
  return view;
}
