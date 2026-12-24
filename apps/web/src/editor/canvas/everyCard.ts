// Every card of the layer on the canvas, drawn or not. React Flow has only those it was given to draw, which in a large
// layer is not all of them, so what concerns all of them asks here.
import type { CardNode } from "./elements.ts";

let all: readonly CardNode[] = [];
let byId: ReadonlyMap<string, CardNode> | null = null;

export function keepCards(cards: readonly CardNode[]): void {
  all = cards;
  byId = null;
}

export const everyCard = (): readonly CardNode[] => all;

export function cardOf(id: string): CardNode | undefined {
  byId ??= new Map(all.map((card) => [card.id, card]));
  return byId.get(id);
}
