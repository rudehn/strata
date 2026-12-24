import { useMemo, useState } from "react";
import type { Point } from "../actions.ts";
import type { Rect } from "./edgePaths.ts";
import { Router, Routes } from "./routes.ts";
import type { LineEnds } from "./routes.ts";
import { rectOfSteps, useViewSteps } from "./useViewSteps.ts";
import type { Opening } from "./useViewSteps.ts";

// In the model's pixels, further than the names reach that are placed for what is on screen, so that a line they keep
// off is routed first.
const MARGIN = 512;

const NONE = new Routes(new Map());

/**
 * How each line in view, or that has been, gets past the cards. While cards are dragged their lines are straight and
 * the rest stay as they were.
 * @param settled Where each card is when nothing is being moved.
 */
export function useRoutes(
  lines: readonly LineEnds[],
  settled: ReadonlyMap<string, Rect>,
  moving: ReadonlyMap<string, Point>,
  opening: Opening,
): Routes {
  const [router] = useState(() => new Router());
  const { steps } = useViewSteps(opening, (next) => next.steps !== null && router.wants(rectOfSteps(next.steps, MARGIN)));
  // Which cards are held changes when a drag starts and ends, and where they are at every move.
  const held = [...moving.keys()].join(" ");
  return useMemo(
    () =>
      steps === null
        ? NONE
        : router.update(lines, settled, rectOfSteps(steps, MARGIN), new Set(held ? held.split(" ") : [])),
    [router, lines, settled, steps, held],
  );
}
