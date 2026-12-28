// Left to right and Suggested: ELK's layered layout, in columns that lines lead through from left to right.
import { STAND_IN } from "@strata/core/drawing";
import type { LineEnds } from "@strata/core/drawing";
import { inOrder } from "./alike.ts";
import { apart } from "./apart.ts";
import { askEngine, childOf } from "./ask.ts";
import type { Engine, Variation } from "./arrange.ts";
import { inGroups, linksOf, looseBlock, neighborsOf } from "./groups.ts";
import type { Link } from "./groups.ts";
import type { Card, LayoutInput, Places } from "./input.ts";
import { byTypeAndName, pack } from "./pack.ts";

// The room between two columns, and what is tried where names need more.
const BETWEEN = 136;
const WIDER = [200, 264];
const OPTIONS = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.randomSeed": "1",
  "elk.layered.spacing.nodeNodeBetweenLayers": String(BETWEEN),
  "elk.layered.crossingMinimization.thoroughness": "40",
  "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
  // What ELK is given is one connected part, or all to be placed together. It would still look for the parts, by walking
  // from card to card one call inside another, which overflows the stack of a worker in WebKit along a long chain.
  "elk.separateConnectedComponents": "false",
};
// The ways of placing cards within a column, the plain one first: each as what it changes of the options. ELK's network
// simplex placement is left out, though it scores as well: it recurses once for every card and every column a line
// passes, which overflows the stack of a worker in WebKit from about 120 cards with 200 lines.
const PLACEMENTS = [
  { "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF" },
  { "elk.layered.nodePlacement.strategy": "LINEAR_SEGMENTS" },
  // Without evening out its four ways of aligning cards: the most compact of them is taken.
  { "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF", "elk.layered.nodePlacement.bk.fixedAlignment": "NONE" },
];
// The room between the cards of a column, the plain one first. ELK does not always keep the room it is asked to, so the
// cards are pushed apart after it.
const GAPS = [32, 56];
// From how many cards with no other line on a card is a hub.
const HUB = 6;

/** The lines between a card and a card outside, which all run the same way in ELK: rightwards from its side. */
function outsideLinks({ cards, lines, outside }: LayoutInput): Link[] {
  const inner = new Set(cards.map(({ id }) => id));
  const sideOf = new Map(outside.map(({ id, side }) => [id, side]));
  const rightwards: LineEnds[] = [];
  for (const { id, sourceId, targetId } of lines) {
    if (inner.has(sourceId) === inner.has(targetId)) continue;
    const [card, other] = inner.has(sourceId) ? [sourceId, targetId] : [targetId, sourceId];
    const left = sideOf.get(other) === "left";
    rightwards.push({ id, sourceId: left ? other : card, targetId: left ? card : other });
  }
  return linksOf(rightwards);
}

/**
 * The links of a hub to turn so that half of its cards with no other line are on its left, the first by type and name.
 * A card is a hub from six such cards up.
 */
function ofHubs(cards: readonly Card[], links: readonly Link[], outer: readonly Link[]): Set<Link> {
  const neighbors = neighborsOf(links);
  const reachesOut = new Set(outer.flatMap(({ from, to }) => [from, to]));
  const alone = (id: string) => neighbors.get(id)?.length === 1 && !reachesOut.has(id);
  const sorted = [...cards].sort(byTypeAndName);
  const rank = new Map(sorted.map(({ id }, at) => [id, at]));
  const turned = new Set<Link>();
  for (const { id } of sorted) {
    const theirs = links.filter(({ from, to }) => (from === id && alone(to)) || (to === id && alone(from)));
    if (theirs.length < HUB) continue;
    const right = theirs.filter(({ from }) => from === id).sort((a, b) => rank.get(a.to)! - rank.get(b.to)!);
    const wanted = Math.floor(theirs.length / 2) - (theirs.length - right.length);
    for (const link of right.slice(0, Math.max(0, wanted))) turned.add(link);
  }
  return turned;
}

/** The links that lead on from a card that also connects to the right outside, to a card that does not. */
function awayFromRight({ outside }: LayoutInput, links: readonly Link[], outer: readonly Link[]): Set<Link> {
  const onRight = new Set(outside.filter(({ side }) => side === "right").map(({ id }) => id));
  const connected = new Set(outer.filter(({ to }) => onRight.has(to)).map(({ from }) => from));
  return new Set(links.filter(({ from, to }) => connected.has(from) && !connected.has(to)));
}

/** Which links to turn, none first. A way that would turn nothing, or only what another does, is left out. */
function directions(input: LayoutInput, links: readonly Link[], outer: readonly Link[]): Set<Link>[] {
  const half = ofHubs(input.cards, links, outer);
  const away = awayFromRight(input, links, outer);
  const both = new Set([...half, ...away]);
  return [
    new Set<Link>(),
    ...[half, away].filter((turned) => turned.size > 0),
    ...(both.size > half.size && both.size > away.size ? [both] : []),
  ];
}

/** Outside cards not counted: each group on its own. */
const apartFromOutside = (input: LayoutInput, engine: Engine, links: readonly Link[], options: Record<string, string>) =>
  inGroups(input, links, async (group, own) => apart(group, await askEngine(engine, group.map(childOf), own, options)));

/** Outside cards counted: one run for all cards with a line, with the outside cards held in the first or last column. */
async function withOutside(
  input: LayoutInput,
  engine: Engine,
  links: readonly Link[],
  outer: readonly Link[],
  options: Record<string, string>,
): Promise<Places> {
  const all = [...links, ...outer];
  const linked = neighborsOf(all);
  const sorted = [...input.cards].sort(byTypeAndName);
  const joined = sorted.filter(({ id }) => linked.has(id));
  const beside = input.outside
    .filter(({ id }) => linked.has(id))
    .map(({ id, side }) => ({
      id,
      ...STAND_IN,
      layoutOptions: { "elk.layered.layering.layerConstraint": side === "left" ? "FIRST" : "LAST" },
    }));
  const places = await askEngine(engine, [...joined.map(childOf), ...beside], all, options);
  const loose = sorted.filter(({ id }) => !linked.has(id));
  // The places of the outside cards are left behind: they find their own beside the cards.
  return pack([{ cards: joined, places: apart(joined, places) }, ...(loose.length > 0 ? [looseBlock(loose)] : [])]);
}

/**
 * Outside cards not counted and then counted, with the lines turned each way, placed each way with both gaps.
 * @param turning Whether to try lines that run to the left, as Suggested does.
 */
export function columns(input: LayoutInput, engine: Engine, turning: boolean): Variation[] {
  const inner = new Set(input.cards.map(({ id }) => id));
  const links = linksOf(input.lines.filter(({ sourceId, targetId }) => inner.has(sourceId) && inner.has(targetId)));
  const outer = outsideLinks(input);
  const ways = turning ? directions(input, links, outer) : [new Set<Link>()];
  // Without a line to the outside there is nothing to count, and one run for all would not pack what is apart.
  const counting = outer.length > 0 ? [false, true] : [false];
  return counting.flatMap((counted) =>
    ways.flatMap((way) => {
      const oriented = links.map((link) => (way.has(link) ? { ...link, from: link.to, to: link.from } : link));
      const turned = [...way].reduce((sum, { count }) => sum + count, 0);
      const variation = (placement: (typeof PLACEMENTS)[number], gap: number, between: number): Variation => {
        const options = {
          ...OPTIONS,
          ...placement,
          "elk.spacing.nodeNode": String(gap),
          "elk.layered.spacing.nodeNodeBetweenLayers": String(between),
        };
        const laid = counted
          ? () => withOutside(input, engine, oriented, outer, options)
          : () => apartFromOutside(input, engine, oriented, options);
        const lay = async () => inOrder(input.cards, input.lines, await laid());
        const wider = () => WIDER.map((more) => variation(placement, gap, more));
        return between === BETWEEN ? { lay, turned, wider } : { lay, turned };
      };
      return PLACEMENTS.flatMap((placement) => GAPS.map((gap) => variation(placement, gap, BETWEEN)));
    }),
  );
}
