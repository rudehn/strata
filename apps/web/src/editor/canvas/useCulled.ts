import { useLayoutEffect, useMemo, useRef } from "react";
import { cardsInView, linesInView } from "./culling.ts";
import type { Rect } from "./edgePaths.ts";
import type { CardNode, LineEdge } from "./elements.ts";
import { rectOfSteps, useViewSteps } from "./useViewSteps.ts";
import type { Opening } from "./useViewSteps.ts";

// Up to this many cards, all are drawn and a pan only moves them. Beyond it, only those in view are.
const ALL_DRAWN = 600;

interface Drawn {
  nodes: CardNode[];
  edges: LineEdge[];
}

interface Kept {
  focusedNode: string | null;
  focusedEdge: string | null;
  /** The cards being dragged. */
  moving: ReadonlyMap<string, unknown>;
}

const same = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** `work`, which does not work again what it was last asked for. */
function rememberingLast<A, R>(work: (asked: A) => R): (asked: A) => R {
  let last: { asked: A; answer: R } | undefined;
  return (asked) => {
    if (!last || last.asked !== asked) last = { asked, answer: work(asked) };
    return last.answer;
  };
}

/**
 * The cards and lines to give React Flow: of a large layer those in view, what is selected, has the keyboard or is being
 * dragged, and the cards at the ends of those lines.
 */
export function useCulled(
  nodes: CardNode[],
  edges: LineEdge[],
  boxes: ReadonlyMap<string, Rect>,
  kept: Kept,
  opening: Opening,
): Drawn {
  const large = nodes.length > ALL_DRAWN;
  const { focusedNode, focusedEdge, moving } = kept;
  // Whether to render again and what to draw then are the same question, so the last answer is remembered.
  const cull = useMemo(() => {
    const work = (steps: string | null): Drawn => {
      if (!large || steps === null) return { nodes, edges };
      const view = rectOfSteps(steps);
      const lines = linesInView(edges, boxes, view, (edge) =>
        edge.selected === true || edge.id === focusedEdge || moving.has(edge.source) || moving.has(edge.target),
      );
      const ends = new Set<string>();
      for (const { source, target } of lines) ends.add(source).add(target);
      const inHand = (node: CardNode) => node.selected === true || node.dragging === true || node.id === focusedNode;
      return { nodes: cardsInView(nodes, view, inHand, ends), edges: lines };
    };
    return rememberingLast(work);
  }, [large, nodes, edges, boxes, focusedNode, focusedEdge, moving]);
  const shown = useRef<Drawn>({ nodes, edges });
  // A view that shows the same is nothing to render again for.
  const { steps } = useViewSteps(opening, (next) => {
    if (!large) return false;
    const to = cull(next.steps);
    return !same(to.nodes, shown.current.nodes) || !same(to.edges, shown.current.edges);
  });
  const drawn = useMemo(() => cull(steps), [cull, steps]);
  useLayoutEffect(() => {
    shown.current = drawn;
  });
  return drawn;
}
