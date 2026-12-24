// What a box drawn on the canvas takes. React Flow looks only among the cards it has been given, which in a large layer
// is not all of them, so it is looked for here, by the rule React Flow has: a card is taken when it is wholly inside.
import type { Rect } from "./edgePaths.ts";
import type { CardNode } from "./elements.ts";

/** A rectangle of the canvas, in the model's coordinates, as the view is now. */
export function inModel({ x, y, width, height }: Rect, [tx, ty, zoom]: readonly [number, number, number]): Rect {
  return { x: (x - tx) / zoom, y: (y - ty) / zoom, width: width / zoom, height: height / zoom };
}

export function cardsInBox(cards: readonly CardNode[], box: Rect): string[] {
  const inside = ({ position: { x, y }, width = 0, height = 0 }: CardNode) =>
    x >= box.x && y >= box.y && x + width <= box.x + box.width && y + height <= box.y + box.height;
  return cards.filter((card) => card.type === "card" && card.selectable !== false && inside(card)).map(({ id }) => id);
}
