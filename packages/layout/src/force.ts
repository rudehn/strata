// Force: ELK's stress layout, where linked cards pull together and others keep apart, with overlaps pushed out after.
import { apart } from "./apart.ts";
import { askEngine, childOf } from "./ask.ts";
import type { Engine, Variation } from "./arrange.ts";
import { inGroups, linksOf } from "./groups.ts";
import type { LayoutInput } from "./input.ts";

// The lengths ELK is to aim for with each line, the plain one first.
const LENGTHS = [280, 220, 360];
// The most rounds of its stress step, which would otherwise go on until a round changes little.
const ROUNDS = "300";

export function force({ cards, lines }: LayoutInput, engine: Engine): Variation[] {
  const links = linksOf(lines);
  return LENGTHS.map((length) => ({
    lay: () =>
      inGroups(cards, links, async (group, own) => {
        const places = await askEngine(engine, group.map(childOf), own, {
          "elk.algorithm": "stress",
          "elk.randomSeed": "1",
          "elk.stress.desiredEdgeLength": String(length),
          "elk.stress.iterationLimit": ROUNDS,
        });
        return apart(group, places);
      }),
  }));
}
