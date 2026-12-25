import { layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { boxesOf, linesOf } from "./elements.ts";
import { overLines } from "./overLines.ts";
import { drawnOver, overlayOf } from "./proposed.ts";

const node = (id: string, x: number, parentId: string | null = null): GraphNode =>
  ({ id, parentId, type: "", name: id.toUpperCase(), description: "", properties: {}, x, y: 0, width: 184, height: 64 });
const edge = (id: string, sourceId: string, targetId: string): GraphEdge =>
  ({ id, sourceId, targetId, type: "cable", name: "", color: null, pattern: null, properties: {} });
const graphOf = (nodes: GraphNode[], edges: GraphEdge[]): Graph => ({
  name: "",
  description: "",
  nodes: new Map(nodes.map((each) => [each.id, each])),
  edges: new Map(edges.map((each) => [each.id, each])),
});
const nodes = [node("a", 0), node("b", 640), node("c", 0, "b"), node("d", 400, "b")];
const nothing = { nodes: new Set<string>(), edges: new Set<string>() };
const places = new Map<string, { x: number; y: number }>();

function over(graph: Graph, proposed: Graph) {
  const view = layerView(graph, null);
  const lines = linesOf(graph, view, nothing, {});
  const overlay = overlayOf(graph, proposed, null, places);
  const drawn = drawnOver(overlay, view, boxesOf(view.nodes, places));
  return { lines, over: overLines(lines, view, overlay.marks, drawn, graph, proposed) };
}

describe("the lines with a proposal over them", () => {
  const graph = graphOf(nodes, [edge("ab", "a", "b")]);

  it("are the same ones where it does nothing to any", () => {
    const { lines, over: found } = over(graph, graphOf([...nodes, node("e", 900)], [edge("ab", "a", "b")]));

    expect(found[0]).toBe(lines[0]);
  });

  it("fan out the one it adds beside the one that is there", () => {
    const { over: found } = over(graph, graphOf(nodes, [edge("ab", "a", "b"), edge("ba", "b", "a")]));

    expect(found.map(({ data }) => [data!.mark, Math.abs(data!.offset)])).toEqual([
      [undefined, 0.5],
      ["added", 0.5],
    ]);
    expect(found[1]).toMatchObject({ selectable: false, focusable: false, ariaLabel: "Connection from B to A: cable, proposed to be added" });
  });

  it("say how many of a combined line's connections it would remove", () => {
    const two = graphOf(nodes, [edge("ac", "a", "c"), edge("ad", "a", "d")]);

    const some = over(two, graphOf(nodes, [edge("ac", "a", "c")])).over[0]!;
    const all = over(two, graphOf(nodes, [])).over[0]!;

    expect(some.data!.mark).toBe("changed");
    expect(some.ariaLabel).toContain(", 1 of 2 proposed to be removed");
    expect(all.data!.mark).toBe("removed");
    expect(all.ariaLabel).toContain(", proposed to be removed");
  });
});
