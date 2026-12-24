// What of a large layer is drawn. React Flow would leave out a line by the box round its two cards, which a bent line
// reaches out of, so the choosing is done here: cards and lines out of view are not given to it.
import { curveOf, FAN, loopBox } from "./edgePaths.ts";
import type { Rect } from "./edgePaths.ts";
import type { CardNode, LineEdge } from "./elements.ts";
import { overlaps } from "./grid.ts";

const bare = new WeakMap<CardNode, CardNode>();

/**
 * The cards to give React Flow, which then holds and works over no others. It draws no line without the two cards it
 * joins, so one out of view that a line drawn ends at is given as a bare end, which costs next to nothing.
 *
 * @param keep Whether a card is to be drawn wherever it is.
 * @param ends The cards that the lines drawn end at.
 */
export function cardsInView(
  nodes: CardNode[],
  view: Rect,
  keep: (node: CardNode) => boolean,
  ends: ReadonlySet<string> = new Set(),
): CardNode[] {
  const drawn: CardNode[] = [];
  for (const node of nodes) {
    const { position, width = 0, height = 0 } = node;
    if (keep(node) || overlaps({ ...position, width, height }, view)) drawn.push(node);
    else if (ends.has(node.id)) drawn.push(endOf(node));
  }
  return drawn;
}

/** The same object for the same card, so that React Flow leaves it alone. */
function endOf(node: CardNode): CardNode {
  let out = bare.get(node);
  if (!out) bare.set(node, (out = { ...node, type: "away", focusable: false, selectable: false }));
  return out;
}

const bounds = new WeakMap<LineEdge, { a: Rect; b: Rect; within: Rect }>();

/** The box a line is within, as it is routed. Worked out once for a line, as a pan asks again and again. */
function boundsOf(edge: LineEdge, boxes: ReadonlyMap<string, Rect>): Rect | null {
  const [a, b] = [boxes.get(edge.source), boxes.get(edge.target)];
  if (!a || !b) return null;
  const last = bounds.get(edge);
  if (last?.a === a && last.b === b) return last.within;
  const within = measure(edge, a, b);
  bounds.set(edge, { a, b, within });
  return within;
}

function measure({ source, target, data }: LineEdge, a: Rect, b: Rect): Rect {
  const { offset, route } = data!;
  if (source === target) return loopBox(a, offset);
  const { start, control, end } = curveOf(a, b, offset * FAN + (route?.bend ?? 0));
  // A curve goes half way to its control point.
  const middle = { x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4 };
  const left = Math.min(start.x, middle.x, end.x);
  const top = Math.min(start.y, middle.y, end.y);
  // A level line has no height of its own, and is in view all the same.
  return { x: left - 1, y: top - 1, width: Math.max(start.x, middle.x, end.x) - left + 2, height: Math.max(start.y, middle.y, end.y) - top + 2 };
}

export function linesInView(
  edges: LineEdge[],
  boxes: ReadonlyMap<string, Rect>,
  view: Rect,
  keep: (edge: LineEdge) => boolean,
): LineEdge[] {
  return edges.filter((edge) => {
    if (keep(edge)) return true;
    const within = boundsOf(edge, boxes);
    return within !== null && overlaps(within, view);
  });
}
