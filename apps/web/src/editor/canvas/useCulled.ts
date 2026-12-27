import type { Point, Rect } from "@strata/core";
import { useLayoutEffect, useMemo, useRef } from "react";
import type { Routes } from "@strata/core/drawing";
import { cardsInView, linesInView } from "./culling.ts";
import type { CardNode, LineEdge } from "./elements.ts";
import { rectOfArea, useViewArea } from "./useViewArea.ts";
import type { Opening } from "./useViewArea.ts";

// Up to this many cards, all are drawn and a pan only moves them. Beyond it, only those in view are.
const ALL_DRAWN = 600;

interface Drawn {
  nodes: CardNode[];
  edges: LineEdge[];
}

interface Kept {
  focusedNode: string | null;
  focusedEdge: string | null;
  naming: string | null;
  /** The card a drag is measured by, which React Flow has to go on holding wherever the view goes. */
  lead: string | null;
  /** Where the cards being dragged are. */
  moving: ReadonlyMap<string, Point>;
}

const same = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** The boxes with what is being moved where it has got to. */
function movedBoxes(boxes: ReadonlyMap<string, Rect>, moving: ReadonlyMap<string, Point>): ReadonlyMap<string, Rect> {
  const at = new Map(boxes);
  for (const [id, position] of moving) {
    const box = boxes.get(id);
    if (box) at.set(id, { ...box, ...position });
  }
  return at;
}

/** `work`, which does not work again what it was last asked for. */
function rememberingLast<A, R>(work: (asked: A) => R): (asked: A) => R {
  let last: { asked: A; answer: R } | undefined;
  return (asked) => {
    if (!last || last.asked !== asked) last = { asked, answer: work(asked) };
    return last.answer;
  };
}

/**
 * The cards and lines to give React Flow: of a large layer those in view, the card or line with the keyboard, the card
 * being named, the one a drag is measured by, and bare ends for the other cards that those lines join. What is selected
 * is not drawn for being so, as that can be everything.
 */
export function useCulled(
  nodes: CardNode[],
  edges: LineEdge[],
  boxes: ReadonlyMap<string, Rect>,
  routes: Routes,
  kept: Kept,
  opening: Opening,
): Drawn {
  const large = nodes.length > ALL_DRAWN;
  const { focusedNode, focusedEdge, naming, lead, moving } = kept;
  // Whether to render again and what to draw then are the same question, so the last answer is remembered.
  const cull = useMemo(() => {
    const work = (area: string | null): Drawn => {
      if (!large || area === null) return { nodes, edges };
      const view = rectOfArea(area);
      // What is being moved is where it has got to, not where it was.
      const at = moving.size === 0 ? boxes : movedBoxes(boxes, moving);
      const lines = linesInView(edges, at, routes, view, (edge) => edge.id === focusedEdge);
      const ends = new Set<string>();
      for (const { source, target } of lines) ends.add(source).add(target);
      const inHand = (node: CardNode) => node.id === focusedNode || node.id === naming || node.id === lead;
      return { nodes: cardsInView(nodes, view, inHand, ends), edges: lines };
    };
    return rememberingLast(work);
  }, [large, nodes, edges, boxes, routes, focusedNode, focusedEdge, naming, lead, moving]);
  const shown = useRef<Drawn>({ nodes, edges });
  // A view that shows the same is nothing to render again for.
  const { area } = useViewArea(opening, (next) => {
    if (!large) return false;
    const to = cull(next.area);
    return !same(to.nodes, shown.current.nodes) || !same(to.edges, shown.current.edges);
  });
  const drawn = useMemo(() => cull(area), [cull, area]);
  useLayoutEffect(() => {
    shown.current = drawn;
  });
  return drawn;
}
