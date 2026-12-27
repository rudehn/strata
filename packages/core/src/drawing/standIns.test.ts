import { describe, expect, it } from "vitest";
import type { Rect } from "../geometry.ts";
import { overlaps } from "../grid.ts";
import { layerView } from "../layers.ts";
import type { Graph, GraphEdge, GraphNode } from "../schema.ts";
import { edgePath, fanOut } from "./edgePaths.ts";
import { placeStandIns, STAND_IN } from "./standIns.ts";

const node = (id: string, parentId: string | null = null): GraphNode => ({
  id, parentId, type: "", name: id, description: "", properties: {}, x: 0, y: 0, width: 184, height: 64,
});
const edge = (sourceId: string, targetId: string): GraphEdge => ({
  id: `${sourceId}-${targetId}`, sourceId, targetId, type: "", name: "", color: null, pattern: null, properties: {},
});
const graphOf = (nodes: GraphNode[], edges: GraphEdge[]): Graph => ({
  name: "Shop",
  description: "",
  nodes: new Map(nodes.map((item) => [item.id, item])),
  edges: new Map(edges.map((item) => [item.id, item])),
});
const box = (x: number, y: number): Rect => ({ x, y, width: 184, height: 64 });

/** Inside "open": a at the top, b far below it. Outside: callers and callees. */
const inside = [node("open"), node("a", "open"), node("b", "open")];
const boxes = new Map([["a", box(0, 0)], ["b", box(400, 600)]]);

const place = (outside: string[], edges: GraphEdge[]) => {
  const view = layerView(graphOf([...inside, ...outside.map((id) => node(id))], edges), "open");
  return placeStandIns(view, boxes);
};

describe("placeStandIns", () => {
  it("puts one whose connections all lead in on the left, and any other on the right", () => {
    const places = place(["caller", "callee", "both"], [
      edge("caller", "a"),
      edge("a", "callee"),
      edge("both", "a"),
      edge("b", "both"),
    ]);

    expect(places.get("caller")!.x + STAND_IN.width).toBeLessThan(0);
    expect(places.get("callee")!.x).toBeGreaterThan(584);
    expect(places.get("both")!.x).toBe(places.get("callee")!.x);
  });

  it("orders a column by the middle height of what its connections reach", () => {
    const places = place(["low", "high", "middle"], [
      edge("low", "b"),
      edge("high", "a"),
      edge("middle", "a"),
      edge("middle", "b"),
    ]);

    expect(places.get("high")!.y).toBeLessThan(places.get("middle")!.y);
    expect(places.get("middle")!.y).toBeLessThan(places.get("low")!.y);
    // Level with what it reaches, when nothing is in the way.
    expect(places.get("low")!.y).toBe(600);
  });

  it("overlaps neither another stand-in nor what is inside", () => {
    const outside = Array.from({ length: 12 }, (_, n) => `out${n}`);
    const places = place(outside, outside.map((id, n) => (n % 2 ? edge(id, "a") : edge("a", id))));

    const all = [...boxes.values(), ...[...places.values()].map(({ x, y }) => ({ x, y, ...STAND_IN }))];
    expect(places.size).toBe(12);
    for (const [index, one] of all.entries()) {
      for (const other of all.slice(index + 1)) expect(overlaps(one, other)).toBe(false);
    }
  });

  it("has nothing to place in an empty layer", () => {
    const view = layerView(graphOf([node("open"), node("caller")], [edge("caller", "open")]), "open");

    expect(placeStandIns(view, new Map()).size).toBe(0);
  });
});

describe("stand-ins that reach the same height", () => {
  it("stand as a group centred on it", () => {
    const places = place(["one", "two", "three"], [edge("one", "b"), edge("two", "b"), edge("three", "b")]);

    const middles = [...places.values()].map(({ y }) => y + STAND_IN.height / 2).sort((a, b) => a - b);
    // What they reach has its middle at 632.
    expect(Math.abs(middles[1]! - 632)).toBeLessThanOrEqual(4);
    expect(middles[2]! - middles[1]!).toBe(middles[1]! - middles[0]!);
  });

  it("are ordered by name, not by id", () => {
    const named = [{ ...node("1"), name: "Zebra" }, { ...node("2"), name: "Ant" }];
    const view = layerView(graphOf([...inside, ...named], [edge("1", "a"), edge("2", "a")]), "open");

    const places = placeStandIns(view, boxes);

    expect(places.get("2")!.y).toBeLessThan(places.get("1")!.y);
  });

  it("are ordered by the numbers in their names as numbers", () => {
    const names = ["Disk 10", "Disk 2", "Disk 1"];
    const named = names.map((name, index) => ({ ...node(`${index}`), name }));
    const view = layerView(graphOf([...inside, ...named], named.map(({ id }) => edge(id, "a"))), "open");

    const places = placeStandIns(view, boxes);

    const down = [...named].sort((a, b) => places.get(a.id)!.y - places.get(b.id)!.y).map(({ name }) => name);
    expect(down).toEqual(["Disk 1", "Disk 2", "Disk 10"]);
  });

  it("stand with Port 2 above Port 10 when they are level", () => {
    // By id, Port 10 would be first.
    const named = [{ ...node("1"), name: "Port 10" }, { ...node("2"), name: "Port 2" }];
    const view = layerView(graphOf([...inside, ...named], [edge("1", "a"), edge("2", "a")]), "open");

    const places = placeStandIns(view, boxes);

    expect(places.get("2")!.y).toBeLessThan(places.get("1")!.y);
  });

  it("put one with no name first, whatever the card shows for it", () => {
    const named = [{ ...node("1"), name: "Ant" }, { ...node("2"), name: "  " }];
    const view = layerView(graphOf([...inside, ...named], [edge("1", "a"), edge("2", "a")]), "open");

    const places = placeStandIns(view, boxes);

    expect(places.get("2")!.y).toBeLessThan(places.get("1")!.y);
  });
});

/** Each line that runs over a stand-in it does not end at, as "line over card", taking the paths as they are drawn. */
function crossings(at: ReadonlyMap<string, Rect>, edges: GraphEdge[]): string[] {
  const nodes = [...at.keys()].map((id) => node(id, "open"));
  const outside = [...new Set(edges.flatMap((one) => [one.sourceId, one.targetId]))].filter((id) => !at.has(id));
  const view = layerView(graphOf([node("open"), ...nodes, ...outside.map((id) => node(id))], edges), "open");
  const standIns = new Map(
    [...placeStandIns(view, at)].map(([id, place]) => [id, { ...place, ...STAND_IN }] as const),
  );
  // With more than 12 on a side, one card stands for the last of them, and its lines are to stay clear too.
  expect(standIns.size).toBe(Math.min(outside.length, 12));
  const boxOf = (id: string) => at.get(id) ?? standIns.get(id)!;
  const offsets = fanOut(view.lines);
  const found: string[] = [];
  for (const { id, sourceId, targetId } of view.lines) {
    const line = edgePath(boxOf(sourceId), boxOf(targetId), offsets.get(id)!);
    const points = Array.from({ length: 2001 }, (_, n) => line.at(n / 2000));
    for (const [standIn, { x, y, width, height }] of standIns) {
      if (standIn === sourceId || standIn === targetId) continue;
      if (points.some((p) => p.x > x && p.x < x + width && p.y > y && p.y < y + height)) {
        found.push(`${sourceId} to ${targetId} over ${standIn}`);
      }
    }
  }
  return found;
}

const names = (count: number, stem = "out") => Array.from({ length: count }, (_, n) => `${stem}${String(n).padStart(2, "0")}`);

const SIDES: [string, (outside: string, hub: string) => GraphEdge[]][] = [
  ["on the left", (outside, hub) => [edge(outside, hub)]],
  ["on the right", (outside, hub) => [edge(hub, outside)]],
  ["joined both ways", (outside, hub) => [edge(hub, outside), edge(outside, hub)]],
];

describe("lines and stand-ins", () => {
  // The hub alone, and with something further off on each side of it, so that a column is not right beside it.
  const layers: [string, [string, Rect][]][] = [
    ["alone", [["hub", box(0, 0)]]],
    ["with a node to its right and below", [["hub", box(0, 0)], ["other", box(400, 600)]]],
    ["with a node to its left and above", [["other", box(-400, -600)], ["hub", box(0, 0)]]],
  ];

  for (const [side, edges] of SIDES) {
    for (const count of [3, 5, 6, 9, 12, 25, 60]) {
      it(`of ${count} on one node ${side} do not cross`, () => {
        for (const [layer, boxes] of layers) {
          const joined = names(count).flatMap((id) => edges(id, "hub"));
          expect(crossings(new Map(boxes), joined), layer).toEqual([]);
        }
      });
    }
  }

  const spreads: [string, [string, Rect, number][]][] = [
    ["a stack of three", [["a", box(0, 0), 4], ["b", box(0, 160), 3], ["c", box(0, 320), 3]]],
    ["two far apart", [["a", box(0, 0), 5], ["b", box(0, 600), 5]]],
    ["two close, unevenly", [["a", box(0, 0), 8], ["b", box(0, 120), 2]]],
    ["two side by side and lower", [["a", box(0, 0), 7], ["b", box(320, 240), 3]]],
    ["five in a column", [["a", box(0, 0), 2], ["b", box(0, 120), 2], ["c", box(0, 240), 2], ["d", box(0, 360), 2], ["e", box(0, 480), 2]]],
  ];

  for (const [side, edges] of SIDES) {
    for (const [spread, hubs] of spreads) {
      it(`of 10 on ${spread}, ${side}, do not cross`, () => {
        const boxes = new Map(hubs.map(([id, at]) => [id, at]));
        const joined = hubs.flatMap(([hub, , count]) => names(count, hub + "-out").flatMap((id) => edges(id, hub)));
        expect(crossings(boxes, joined)).toEqual([]);
      });
    }
  }
});

describe("stand-ins with several lines to one card", () => {
  const several = (count: number, one: string, other: string) =>
    Array.from({ length: count }, (_, n) => ({ ...edge(one, other), id: `${one}-${other}-${n}` }));
  const hubs: [string, Rect][][] = [
    [["hub", box(0, 0)]],
    [["hub", box(0, 0)], ["other", box(400, 600)]],
  ];

  for (const [side, pair] of SIDES) {
    for (const lines of [2, 3, 4, 5, 6]) {
      it(`${side}, ${lines} lines each, pass no neighbour in their column`, () => {
        for (const layer of hubs) {
          for (const counts of [[lines, 1], [1, lines], [lines, lines], [lines, lines, lines], [1, lines, 1]]) {
            const joined = counts.flatMap((count, n) =>
              pair(`out${n}`, "hub").flatMap((one) => several(count, one.sourceId, one.targetId)),
            );
            expect(crossings(new Map(layer), joined), counts.join()).toEqual([]);
          }
        }
      });
    }
  }

  it("pass the card for what is left out, and it passes them", () => {
    // The 11 with the most are shown, the lowest of them with a fan; the two left out lead to the same card both ways.
    const shown = names(11).flatMap((id) => several(6, id, "hub"));
    const rest = names(2, "rest").flatMap((id) => [...several(1, id, "hub"), ...several(1, "hub", id), ...several(1, id, "hub")]);

    expect(crossings(new Map([["hub", box(0, 0)]]), [...shown, ...rest.map((one, n) => ({ ...one, id: `rest${n}` }))])).toEqual([]);
  });

  it("stand as close as ever where few lines fan out", () => {
    const places = place(names(3), [...names(3).map((id) => edge(id, "a")), { ...edge("out01", "a"), id: "again" }]);

    const down = [...places.values()].map(({ y }) => y).sort((a, b) => a - b);
    expect([down[1]! - down[0]!, down[2]! - down[1]!]).toEqual([88, 88]);
  });
});

describe("a few stand-ins", () => {
  it("stand in a straight column beside the contents", () => {
    const places = place(names(5), names(5).map((id) => edge(id, "a")));

    expect(new Set([...places.values()].map(({ x }) => x))).toEqual(new Set([-344]));
  });

  it("do so however many there are, where each is level with what it reaches", () => {
    const hubs = names(20, "hub");
    const boxes = new Map(hubs.map((id, n) => [id, box(0, n * 88)]));
    const view = layerView(
      graphOf([node("open"), ...hubs.map((id) => node(id, "open")), ...names(20).map((id) => node(id))],
        names(20).map((id, n) => edge(id, hubs[n]!))),
      "open",
    );

    expect(new Set([...placeStandIns(view, boxes).values()].map(({ x }) => x))).toEqual(new Set([-344]));
  });
});

describe("the card for what is left out", () => {
  const outside = names(20);
  // The one that would be left out is level with "a" at the top, those shown with "b" far below.
  const edges = [
    ...outside.slice(0, 11).flatMap((id) => [edge(id, "b"), edge(id, "b")]),
    ...outside.slice(11).map((id) => edge(id, "a")),
  ];

  it("is the last of its column, whatever it reaches", () => {
    const places = place(outside, edges);

    const lowest = [...places].sort(([, one], [, other]) => other.y - one.y)[0]!;
    expect(lowest[0]).toBe("more:left");
    expect(places.size).toBe(12);
  });

  it("overlaps no other card", () => {
    const all = [...place(outside, edges).values()].map(({ x, y }) => ({ x, y, ...STAND_IN }));

    for (const [index, one] of all.entries()) {
      for (const other of all.slice(index + 1)) expect(overlaps(one, other)).toBe(false);
    }
  });
});

describe("many stand-ins", () => {
  it("are placed quickly, and alike each time", () => {
    const outside = names(400);
    const view = layerView(
      graphOf([...inside, ...outside.map((id) => node(id))], outside.map((id) => edge(id, "a"))),
      "open",
    );
    const started = Date.now();

    const places = placeStandIns(view, boxes);

    expect(Date.now() - started).toBeLessThan(200);
    expect(placeStandIns(view, boxes)).toEqual(places);
  });
});
