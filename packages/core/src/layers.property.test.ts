import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { edge, id, node } from "./testFixtures.ts";
import { connectionsFromInside, layerView } from "./index.ts";
import type { Graph, GraphEdge, LayerId, LayerView } from "./index.ts";

const TYPES = ["", "a", "b"];

interface Case {
  graph: Graph;
  layer: LayerId;
  hidden: ReadonlySet<string>;
}

const cases: fc.Arbitrary<Case> = fc
  .uniqueArray(fc.uuid(), { minLength: 1, maxLength: 10, size: "max" })
  .chain((ids) =>
    fc.record({
      ids: fc.constant(ids),
      // A node is only ever inside an earlier one, so no chain of containers loops.
      parents: fc.tuple(...ids.map((_, i) => (i === 0 ? fc.constant(-1) : fc.integer({ min: -1, max: i - 1 })))),
      ends: fc.array(
        fc.record({
          source: fc.nat(ids.length - 1),
          target: fc.nat(ids.length - 1),
          type: fc.constantFrom(...TYPES),
        }),
        { maxLength: 20, size: "max" },
      ),
      layer: fc.option(fc.constantFrom(...ids)),
      hidden: fc.subarray(TYPES),
    }),
  )
  .map(({ ids, parents, ends, layer, hidden }) => {
    const nodes = ids.map((each, i) => node(i, { id: each, parentId: ids[parents[i] ?? -1] ?? null }));
    const edges = ends.map(({ source, target, type }, i) =>
      edge(i, 0, 0, { id: id(i), sourceId: ids[source]!, targetId: ids[target]!, type }),
    );
    return {
      graph: {
        name: "Shop",
        description: "",
        nodes: new Map(nodes.map((each) => [each.id, each])),
        edges: new Map(edges.map((each) => [each.id, each])),
      },
      layer,
      hidden: new Set(hidden),
    };
  });

// The rules of the spec, as slowly and plainly as they can be put.
function expectation({ graph, layer, hidden }: Case) {
  /** The node, then what holds it, out to the top. */
  const chain = (start: LayerId): string[] => {
    const ids: string[] = [];
    for (let at = start; at !== null; at = graph.nodes.get(at)!.parentId) ids.push(at);
    return ids;
  };
  const within = (end: string) => layer === null || chain(end).slice(1).includes(layer);
  const visible = [...graph.nodes.values()].filter((each) => each.parentId === layer).map((each) => each.id);
  const card = (end: string): string => {
    if (within(end)) return visible.find((each) => chain(end).includes(each))!;
    const notHoldingLayer = chain(end).filter((each) => !chain(layer).includes(each));
    return notHoldingLayer.at(-1) ?? end;
  };
  const drawn = ({ sourceId, targetId, type }: GraphEdge): boolean => {
    if (hidden.has(type)) return false;
    if (!within(sourceId) && !within(targetId)) return false;
    if (card(sourceId) !== card(targetId)) return true;
    return sourceId === targetId && sourceId === card(sourceId);
  };

  const edges = [...graph.edges.values()].filter(drawn);
  const moved = ({ sourceId, targetId }: GraphEdge) => card(sourceId) !== sourceId || card(targetId) !== targetId;
  const together = (a: GraphEdge, b: GraphEdge) =>
    a === b ||
    (moved(a) && moved(b) && card(a.sourceId) === card(b.sourceId) && card(a.targetId) === card(b.targetId));
  const lines = edges
    .filter((first) => edges.find((other) => together(first, other)) === first)
    .map((first) => {
      const members = edges.filter((other) => together(first, other));
      const sourceId = card(first.sourceId);
      const targetId = card(first.targetId);
      return { id: members.length === 1 ? first.id : `${sourceId}>${targetId}`, sourceId, targetId, edges: members };
    });
  const standIns = new Set(edges.flatMap((each) => [each.sourceId, each.targetId].filter((end) => !within(end)).map(card)));
  const inside = visible.flatMap((each) => {
    const count = [...graph.nodes.values()].filter((other) => other.parentId === each).length;
    return count ? [[each, count] as const] : [];
  });
  return {
    nodes: visible.map((each) => graph.nodes.get(each)!),
    standIns: [...standIns].map((each) => graph.nodes.get(each)!),
    lines,
    inside: new Map(inside),
  };
}

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);

/** A view without the order of anything in it. */
const unordered = ({ nodes, standIns, lines, inside }: LayerView) => ({
  nodes: [...nodes].sort(byId),
  standIns: [...standIns].sort(byId),
  lines: lines.map((line) => ({ ...line, edges: [...line.edges].sort(byId) })).sort(byId),
  inside: new Map([...inside].sort(([a], [b]) => a.localeCompare(b))),
});

const check = (property: (given: Case) => void) => fc.assert(fc.property(cases, property), { numRuns: 1000 });

const actual = ({ graph, layer, hidden }: Case) => layerView(graph, layer, hidden);

// Thousands of made-up cases, which a busy machine can take longer over than a test is given by default.
const SLOW = { timeout: 30_000 };

describe("layerView, for any nested graph", SLOW, () => {
  it("joins only cards it shows, and shows no stand-in without a line", async () => {
    await check((given) => {
      const view = actual(given);
      const nodes = view.nodes.map((each) => each.id);
      const standIns = view.standIns.map((each) => each.id);
      const ends = new Set(view.lines.flatMap((line) => [line.sourceId, line.targetId]));

      for (const end of ends) expect([...nodes, ...standIns]).toContain(end);
      for (const standIn of standIns) {
        expect(ends).toContain(standIn);
        expect(nodes).not.toContain(standIn);
      }
      expect(new Set(standIns).size).toBe(standIns.length);
    });
  });

  it("puts no connection in two lines, and gives every line its own id", async () => {
    await check((given) => {
      const { lines } = actual(given);
      const edges = lines.flatMap((line) => line.edges);

      expect(new Set(edges).size).toBe(edges.length);
      expect(new Set(lines.map((line) => line.id)).size).toBe(lines.length);
    });
  });

  it("shows exactly what the spec draws", async () => {
    await check((given) => {
      expect(unordered(actual(given))).toEqual(unordered(expectation(given)));
    });
  });

  it("keeps the model's order in its nodes and lines", async () => {
    await check((given) => {
      const view = actual(given);
      const expected = expectation(given);

      expect(view.nodes).toEqual(expected.nodes);
      expect(view.lines).toEqual(expected.lines);
    });
  });

  it("does not depend on the order of the maps, apart from the order of what it lists", async () => {
    const shuffled = <T>(map: ReadonlyMap<string, T>) =>
      fc.shuffledSubarray([...map], { minLength: map.size }).map((entries) => new Map(entries));
    const reordered = cases.chain((given) =>
      fc
        .tuple(shuffled(given.graph.nodes), shuffled(given.graph.edges))
        .map(([nodes, edges]) => [given, { ...given, graph: { ...given.graph, nodes, edges } }] as const),
    );

    await fc.assert(
      fc.property(reordered, ([given, again]) => {
        expect(unordered(actual(again))).toEqual(unordered(actual(given)));
      }),
      { numRuns: 1000 },
    );
  });
});

describe("connectionsFromInside, for any nested graph", () => {
  it("lists what is drawn on a node's card and is not the node's own", async () => {
    await check(({ graph }) => {
      for (const node of graph.nodes.values()) {
        const drawn = layerView(graph, node.parentId)
          .lines.filter((line) => line.sourceId === node.id || line.targetId === node.id)
          .flatMap((line) => line.edges)
          .filter((edge) => edge.sourceId !== node.id && edge.targetId !== node.id);

        const listed = connectionsFromInside(graph, node.id).map(({ edge }) => edge);

        expect([...listed].sort(byId)).toEqual([...drawn].sort(byId));
      }
    });
  });
});

describe("layerView, for a large model", () => {
  // 10,000 nodes six levels deep, with a layer of 500 at the top.
  function large(): Graph {
    const nodes = new Map<string, ReturnType<typeof node>>();
    let above: string[] = [];
    let n = 0;
    for (const count of [500, 500, 1000, 2000, 3000, 3000]) {
      above = Array.from({ length: count }, (_, i) => {
        const each = node(n++, { parentId: above[i % above.length] ?? null });
        nodes.set(each.id, each);
        return each.id;
      });
    }
    const edges = new Map(
      Array.from({ length: 20_000 }, (_, i) => {
        const each = edge(10_000 + i, (i * 7919) % n, (i * 104_729 + 13) % n);
        return [each.id, each] as const;
      }),
    );
    return { name: "Large", description: "", nodes, edges };
  }

  // Noise only ever adds time, so the fastest of many runs is the closest to what the work costs.
  function fastest(graph: Graph, layer: LayerId): number {
    const times = Array.from({ length: 20 }, () => {
      const start = Date.now();
      const view = layerView(graph, layer);
      const time = Date.now() - start;
      expect(view.lines.length).toBeGreaterThan(0);
      return time;
    });
    return Math.min(...times);
  }

  it.each([
    ["the top", null],
    ["a node", id(0)],
  ])("shows %s in under 50 ms", (_, layer) => {
    expect(fastest(large(), layer)).toBeLessThan(50);
  });

  // Climbing from each end all the way up, instead of once for each node, would take far longer.
  it("shows a model 5,000 deep in under 50 ms", () => {
    const nodes = Array.from({ length: 5000 }, (_, i) => node(i, { parentId: i === 0 ? null : id(i - 1) }));
    nodes.push(node(5000));
    // From the hundred nodes at the bottom of the chain to the node beside it.
    const edges = Array.from({ length: 10_000 }, (_, i) => edge(10_000 + i, 4999 - (i % 100), 5000));
    const graph = {
      name: "Deep",
      description: "",
      nodes: new Map(nodes.map((each) => [each.id, each])),
      edges: new Map(edges.map((each) => [each.id, each])),
    };

    expect(fastest(graph, null)).toBeLessThan(50);
  });
});
