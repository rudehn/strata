// Radial: rings about the card with the most neighbors, wider than high, as cards are.
import type { Variation } from "./arrange.ts";
import { inGroups, linksOf, neighborsOf } from "./groups.ts";
import type { Link } from "./groups.ts";
import type { Card, LayoutInput, Places } from "./input.ts";
import { BETWEEN, byTypeAndName } from "./pack.ts";

// How high the rings are for their width, the plain one first.
const SHAPES = [0.68, 0.5, 0.85];
// How wide the first ring is tried, from its middle to its side, and how much wider each try after it.
const RADIUS = 280;
const GROWTH = 1.1;

/** The cards of a group as a tree from the middle one, each with the angle it stands at. */
function tree(group: readonly Card[], links: readonly Link[]) {
  const neighbors = neighborsOf(links);
  const rank = new Map([...group].sort(byTypeAndName).map(({ id }, at) => [id, at]));
  const most = (a: Card, b: Card) => neighbors.get(b.id)!.length - neighbors.get(a.id)!.length || byTypeAndName(a, b);
  const middle = [...group].sort(most)[0]!.id;

  const depth = new Map([[middle, 0]]);
  const children = new Map<string, string[]>();
  const reached = [middle];
  for (const id of reached) {
    const next = neighbors.get(id)!.filter((other) => !depth.has(other));
    next.sort((a, b) => rank.get(a)! - rank.get(b)!);
    for (const other of next) depth.set(other, depth.get(id)! + 1);
    children.set(id, next);
    reached.push(...next);
  }
  // How many cards each branch ends in, found from the ends back.
  const ends = new Map<string, number>();
  for (const id of [...reached].reverse()) {
    ends.set(id, Math.max(1, children.get(id)!.reduce((sum, child) => sum + ends.get(child)!, 0)));
  }
  const angle = new Map<string, number>();
  const slice = (id: string, from: number, to: number) => {
    angle.set(id, (from + to) / 2);
    let next = from;
    for (const child of children.get(id)!) {
      const end = next + ((to - from) * ends.get(child)!) / ends.get(id)!;
      slice(child, next, end);
      next = end;
    }
  };
  // All the way round, from the top.
  slice(middle, -Math.PI / 2, (Math.PI * 3) / 2);
  return { depth, angle };
}

/** Whether there is room between every two cards, one way or the other. */
function clear(cards: readonly Card[], places: Places): boolean {
  return cards.every((a, i) =>
    cards.slice(i + 1).every((b) => {
      const [one, other] = [places.get(a.id)!, places.get(b.id)!];
      return (
        Math.max(other.x - one.x - a.width, one.x - other.x - b.width) >= BETWEEN ||
        Math.max(other.y - one.y - a.height, one.y - other.y - b.height) >= BETWEEN
      );
    }),
  );
}

/** The group on its rings, as small as leaves room between the cards. */
function rings(group: readonly Card[], links: readonly Link[], shape: number): Places {
  const { depth, angle } = tree(group, links);
  for (let radius = RADIUS; ; radius *= GROWTH) {
    const places = new Map(
      group.map(({ id, width, height }) => {
        const [out, turn] = [radius * depth.get(id)!, angle.get(id)!];
        return [id, { x: Math.cos(turn) * out - width / 2, y: Math.sin(turn) * out * shape - height / 2 }];
      }),
    );
    if (clear(group, places)) return places;
  }
}

export function radial({ cards, lines }: LayoutInput): Variation[] {
  const links = linksOf(lines);
  return SHAPES.map((shape) => ({ lay: () => inGroups(cards, links, (group, own) => rings(group, own, shape)) }));
}
