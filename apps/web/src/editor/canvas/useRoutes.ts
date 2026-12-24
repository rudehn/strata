import { useMemo, useState } from "react";
import type { Point } from "../actions.ts";
import { useEditor } from "./ui.ts";
import type { Rect } from "./edgePaths.ts";
import { Routes } from "./routes.ts";
import { routerOf } from "./routers.ts";
import type { LineEnds } from "./routes.ts";
import { rectOfArea, useViewArea } from "./useViewArea.ts";
import type { Opening } from "./useViewArea.ts";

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
  const { memory, layer } = useEditor();
  const [router] = useState(() => routerOf(memory, layer));
  const { area } = useViewArea(opening, (next) => next.area !== null && router.wants(rectOfArea(next.area, MARGIN)));
  // Which cards are held changes when a drag starts and ends, and where they are at every move.
  const held = [...moving.keys()].join(" ");
  return useMemo(
    () =>
      area === null
        ? NONE
        : router.update(lines, settled, rectOfArea(area, MARGIN), new Set(held ? held.split(" ") : [])),
    [router, lines, settled, area, held],
  );
}
