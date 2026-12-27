// Which cards the lines between them join, for the layouts that go by that.
import type { LineEnds } from "@strata/core/drawing";
import type { Card, Places } from "./input.ts";
import { byTypeAndName, gridOf, pack } from "./pack.ts";

/** Two cards with a line between them: all their lines are one to a layout, whichever way each runs. */
export interface Link {
  /** The ends of the first of the lines. */
  from: string;
  to: string;
  /** How many of the lines run that way. */
  count: number;
}

export function linksOf(lines: readonly LineEnds[]): Link[] {
  const links = new Map<string, Link>();
  for (const { sourceId, targetId } of lines) {
    const ends = sourceId < targetId ? `${sourceId} ${targetId}` : `${targetId} ${sourceId}`;
    const link = links.get(ends);
    if (!link) links.set(ends, { from: sourceId, to: targetId, count: 1 });
    else if (link.from === sourceId) link.count += 1;
  }
  return [...links.values()];
}

/** The cards each card is linked to, for those that are linked to any. */
export function neighborsOf(links: readonly Link[]): Map<string, string[]> {
  const neighbors = new Map<string, string[]>();
  const add = (of: string, other: string) => {
    const found = neighbors.get(of);
    if (found) found.push(other);
    else neighbors.set(of, [other]);
  };
  for (const { from, to } of links) {
    add(from, to);
    add(to, from);
  }
  return neighbors;
}

/** Loose cards in a grid of about as many columns as rows, to be packed after all else. */
export function looseBlock(cards: readonly Card[]) {
  const sorted = [...cards].sort(byTypeAndName);
  return { cards: sorted, places: gridOf(sorted, Math.ceil(Math.sqrt(sorted.length))), loose: true };
}

/**
 * Each group of linked cards laid out on its own, then all packed, the cards without a link among them in a grid.
 * Cards of other ids may be at the ends of links, and are left out.
 * @param layOut Gets the cards of a group by type and name, and the links between them.
 */
export async function inGroups(
  cards: readonly Card[],
  links: readonly Link[],
  layOut: (group: Card[], links: Link[]) => Places | Promise<Places>,
): Promise<Places> {
  const sorted = [...cards].sort(byTypeAndName);
  const byId = new Map(sorted.map((card) => [card.id, card]));
  const inner = links.filter(({ from, to }) => byId.has(from) && byId.has(to));
  const neighbors = neighborsOf(inner);
  const taken = new Set<string>();
  const blocks: { cards: Card[]; places: Places; loose?: boolean }[] = [];
  for (const card of sorted) {
    if (taken.has(card.id) || !neighbors.has(card.id)) continue;
    const reached = [card.id];
    taken.add(card.id);
    // The list grows as it is walked, until nothing more is linked to what is on it.
    for (const id of reached) {
      for (const other of neighbors.get(id)!) {
        if (taken.has(other)) continue;
        taken.add(other);
        reached.push(other);
      }
    }
    const group = reached.map((id) => byId.get(id)!).sort(byTypeAndName);
    const own = new Set(reached);
    blocks.push({ cards: group, places: await layOut(group, inner.filter(({ from }) => own.has(from))) });
  }
  const loose = sorted.filter(({ id }) => !taken.has(id));
  if (loose.length > 0) blocks.push(looseBlock(loose));
  return pack(blocks);
}
