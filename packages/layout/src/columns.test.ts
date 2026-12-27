import type { ElkNode } from "elkjs/lib/elk-api.js";
import { describe, expect, it } from "vitest";
import { atCorner } from "./arrange.ts";
import { columns } from "./columns.ts";
import { createEngine } from "./engine.ts";
import type { LayoutInput } from "./input.ts";
import { cardId, holdsRules, inputOf, inventedLayers, outsideId, SLOW } from "./testLayers.ts";
import type { Described } from "./testLayers.ts";

/** What the engine is asked, in each variation, and how many lines that variation turns. */
async function asked(described: Described, turning: boolean) {
  const input: LayoutInput = inputOf(described);
  const engine = createEngine();
  const found: { turned: number; graphs: ElkNode[] }[] = [];
  let graphs: ElkNode[] = [];
  const variations = columns(input, {
    layout: (graph) => {
      graphs.push(JSON.parse(JSON.stringify(graph)) as ElkNode);
      return engine.layout(graph);
    },
  }, turning);
  for (const { lay, turned = 0 } of variations) {
    graphs = [];
    await lay();
    found.push({ turned, graphs });
  }
  return found;
}

/** The lines of a graph as pairs of where their ends are in the cards. */
const linesOf = (graph: ElkNode, count: number) => {
  const ids = Array.from({ length: count }, (_, index) => cardId(index));
  return graph.edges!.map(({ sources, targets }) => [ids.indexOf(sources[0]!), ids.indexOf(targets[0]!)]);
};
const options = ({ layoutOptions }: ElkNode) => [
  layoutOptions!["elk.layered.nodePlacement.strategy"],
  layoutOptions!["elk.layered.nodePlacement.bk.fixedAlignment"],
  layoutOptions!["elk.spacing.nodeNode"],
];

describe("the variations of columns", { timeout: SLOW }, () => {
  // ELK's network simplex placement is not among them: it recurses once for every card and every column a line passes,
  // which overflowed the stack of a worker in WebKit from about 120 cards with 200 lines.
  it("are three ways of placing and two gaps, the plain one first", async () => {
    const found = await asked(inventedLayers.chain, false);

    expect(found.map(({ graphs }) => options(graphs[0]!))).toEqual([
      ["BRANDES_KOEPF", "BALANCED", "32"],
      ["BRANDES_KOEPF", "BALANCED", "56"],
      ["LINEAR_SEGMENTS", "BALANCED", "32"],
      ["LINEAR_SEGMENTS", "BALANCED", "56"],
      ["BRANDES_KOEPF", "NONE", "32"],
      ["BRANDES_KOEPF", "NONE", "56"],
    ]);
    expect(found[0]!.graphs[0]!.layoutOptions).toMatchObject({
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.randomSeed": "1",
      "elk.layered.spacing.nodeNodeBetweenLayers": "136",
      "elk.layered.crossingMinimization.thoroughness": "40",
      "elk.layered.nodePlacement.bk.fixedAlignment": "BALANCED",
    });
  });

  it("give the engine one line for two cards, however many there are and whichever way", async () => {
    const found = await asked({ cards: [{ name: "a" }, { name: "b" }], links: [[0, 1], [1, 0], [0, 1]] }, false);

    expect(linesOf(found[0]!.graphs[0]!, 2)).toHaveLength(1);
  });

  it("put half of a hub's cards on its left in Suggested, the first by type and name", async () => {
    const found = await asked(inventedLayers.hub, true);
    // None turned, and then half of the hub's.
    expect(found.map(({ turned }) => turned)).toEqual([0, 0, 0, 0, 0, 0, 6, 6, 6, 6, 6, 6]);
    expect(linesOf(found[6]!.graphs[0]!, 13).filter(([, target]) => target === 0).map(([source]) => source)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it("turn only as many of a hub's lines as put half of its cards on its left", async () => {
    const cards = ["Hub", "a", "b", "c", "d", "e", "f"].map((name) => ({ name }));
    // Two of the six already lead to the hub.
    const found = await asked({ cards, links: [[1, 0], [2, 0], [0, 3], [0, 4], [0, 5], [0, 6]] }, true);

    expect(found.at(-1)!.turned).toBe(1);
  });

  it("leave a hub of five alone, and count no card of a hub that has another line", async () => {
    const cards = ["Hub", "a", "b", "c", "d", "e", "f"].map((name) => ({ name }));
    const five: [number, number][] = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5]];

    for (const links of [five, [...five, [0, 6], [6, 1]] satisfies [number, number][]]) {
      expect((await asked({ cards, links }, true)).every(({ turned }) => turned === 0)).toBe(true);
    }
  });

  it("put the cards of one that also connects to the right outside on its left", async () => {
    const found = await asked(
      { cards: [{ name: "a" }, { name: "b" }], outside: ["x"], links: [[0, 1], [0, 1], [0, 2]] },
      true,
    );
    const turned = found.filter((variation) => variation.turned > 0);

    // Both lines of the pair now run left.
    expect(turned.every((variation) => variation.turned === 2)).toBe(true);
    expect(linesOf(turned[0]!.graphs[0]!, 2)).toEqual([[1, 0]]);
    // With outside not counted and counted, and nothing of a hub to turn.
    expect(turned).toHaveLength(12);
  });

  // Looking for the parts, ELK walks from card to card one call inside another, which overflows the stack of a worker in
  // WebKit along a long chain.
  it("never have the engine look for the connected parts of what it is given", async () => {
    const found = [...(await asked(inventedLayers.groups, false)), ...(await asked(inventedLayers.outside, true))];
    const split = found.flatMap(({ graphs }) => graphs.map((g) => g.layoutOptions!["elk.separateConnectedComponents"]));

    expect(new Set(split)).toEqual(new Set(["false"]));
  });

  it("count outside cards in one run, held at the side they are on", async () => {
    const found = await asked(
      { cards: [{ name: "a" }, { name: "b" }, { name: "c" }], outside: ["in", "out"], links: [[3, 0], [1, 4]] },
      false,
    );
    expect(found).toHaveLength(12);
    // Neither card has a line to the other or to the third, so there is nothing to run without the outside.
    expect(found[0]!.graphs).toHaveLength(0);

    const [graph, ...more] = found[6]!.graphs;
    expect(more).toHaveLength(0);
    expect(graph!.layoutOptions!["elk.separateConnectedComponents"]).toBe("false");
    const constraints = Object.fromEntries(
      graph!.children!.map(({ id, layoutOptions }) => [id, layoutOptions?.["elk.layered.layering.layerConstraint"]]),
    );
    expect(constraints).toEqual({
      [cardId(0)]: undefined,
      [cardId(1)]: undefined,
      [outsideId(0)]: "FIRST",
      [outsideId(1)]: "LAST",
    });
    expect(graph!.edges!.map(({ sources, targets }) => [sources[0], targets[0]]).sort()).toEqual(
      [[cardId(1), outsideId(1)], [outsideId(0), cardId(0)]].sort(),
    );
  });

  it("keep two cards that share only an outside card out of the grid of loose ones, where outside is counted", async () => {
    const found = await asked({ cards: [{ name: "a" }, { name: "b" }, { name: "c" }], outside: ["x"], links: [[0, 3], [1, 3]] }, false);
    const inRun = found[6]!.graphs[0]!.children!.map(({ id }) => id).sort();

    expect(inRun).toEqual([cardId(0), cardId(1), outsideId(0)]);
  });
});

describe("the places of columns", { timeout: SLOW }, () => {
  it("leave room between the cards where the engine does not", async () => {
    // Found by trying random layers: with outside cards counted, linear segments and the compact Brandes-Koepf
    // placement put "b" and "d" 21 px apart for the 32 asked.
    const input = inputOf({
      cards: [
        { name: "a", width: 271, height: 94 },
        { name: "b", width: 170, height: 246 },
        { name: "c", width: 54, height: 366 },
        { name: "d", width: 142, height: 335 },
        { name: "e", width: 374, height: 182 },
      ],
      outside: ["x", "y"],
      links: [[2, 1], [3, 4], [6, 3], [6, 1], [6, 4], [5, 0], [5, 4]],
    });

    for (const { lay } of columns(input, createEngine(), false)) holdsRules(input, atCorner(input, await lay()));
  });
});
