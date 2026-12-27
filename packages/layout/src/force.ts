// Force: ELK's stress layout, where linked cards pull together and others keep apart, with overlaps pushed out after.
import { apart } from "./apart.ts";
import type { Engine, Variation } from "./arrange.ts";
import { inGroups, linksOf } from "./groups.ts";
import type { LayoutInput } from "./input.ts";

// The lengths ELK is to aim for with each line, the plain one first.
const LENGTHS = [280, 220, 360];
export function force({ cards, lines }: LayoutInput, engine: Engine): Variation[] {
  const links = linksOf(lines);
  return LENGTHS.map((length) => ({
    lay: () =>
      inGroups(cards, links, async (group, own) => {
        const found = await engine.layout({
          id: "root",
          layoutOptions: {
            "elk.algorithm": "stress",
            "elk.randomSeed": "1",
            "elk.stress.desiredEdgeLength": String(length),
          },
          children: group.map(({ id, width, height }) => ({ id, width, height })),
          edges: own.map(({ from, to }, at) => ({ id: `e${at}`, sources: [from], targets: [to] })),
        });
        return apart(group, new Map(found.children!.map(({ id, x, y }) => [id, { x: x!, y: y! }])));
      }),
  }));
}
