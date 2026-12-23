import { layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import type { Rect } from "./edgePaths.ts";
import { overlaps } from "./grid.ts";
import { placeStandIns, STAND_IN } from "./standIns.ts";

const node = (id: string, parentId: string | null = null): GraphNode => ({
  id, parentId, type: "", name: id, description: "", properties: {}, x: 0, y: 0, width: 184, height: 64,
});
const edge = (sourceId: string, targetId: string): GraphEdge => ({
  id: `${sourceId}-${targetId}`, sourceId, targetId, type: "", name: "", properties: {},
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
});
