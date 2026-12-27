import { emptyGraph, layerView } from "@strata/core";
import type { Graph, Operation, Proposal } from "@strata/core";
import { addEdge, addNode, applied, id } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { cannotArrange, canKeep, inputOf, previewed, sameInput } from "./preview.ts";
import type { Arranging } from "./preview.ts";

const graph = (...operations: Operation[]): Graph => applied(emptyGraph("Shop"), operations).graph;
const proposal: Proposal = { operations: [], baseline: { fields: {}, removed: {} } };

describe("the preview of a view", () => {
  const model = graph(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 96 }), addEdge(10, 1, 2));
  const view = layerView(model, null);

  it("has its cards where the preview has them, and leaves the saved ones alone", () => {
    const moved = previewed(view, new Map([[id(2), { x: 320, y: 8 }]]));

    expect(moved.nodes.map(({ id, x, y }) => [id, x, y])).toEqual([
      [id(1), 0, 0],
      [id(2), 320, 8],
    ]);
    expect(moved.nodes[0]).toBe(view.nodes[0]);
    expect(view.nodes[1]).toMatchObject({ x: 0, y: 96 });
    expect(model.nodes.get(id(2))).toMatchObject({ x: 0, y: 96 });
    expect(moved.lines).toBe(view.lines);
  });

  it("is the same view without one", () => {
    expect(previewed(view, undefined)).toBe(view);
  });
});

describe("why a layer cannot be arranged", () => {
  const inside = id(1);
  const model = graph(addNode(1), addNode(2), addNode(3, { parentId: inside }));

  it("is nothing with two cards or more", () => {
    expect(cannotArrange(model, null, null)).toBeNull();
  });

  it("is that there are fewer than two cards", () => {
    expect(cannotArrange(model, inside, null)).toBe("This layer has fewer than two cards");
    expect(cannotArrange(model, id(2), null)).toBe("This layer has fewer than two cards");
  });

  it("is that a proposal is open", () => {
    expect(cannotArrange(model, null, proposal)).toBe("Accept or discard the proposal first");
  });

  it("is that the layer is only proposed", () => {
    expect(cannotArrange(model, id(9), proposal)).toBe("This layer is only proposed");
  });
});

describe("what a layout goes by", () => {
  const model = graph(addNode(1, { x: 80, y: 40 }), addNode(2, { x: null, y: null }));
  const view = layerView(model, null);

  it("takes the place a card is drawn at where it has none of its own", () => {
    const input = inputOf(model, view, new Map([[id(2), { x: -40, y: 400 }]]));

    expect(input.cards).toHaveLength(2);
    expect(input.corner).toEqual({ x: -40, y: 40 });
  });

  it("is the same by value when asked again, and another once a card has moved", () => {
    const places = new Map([[id(2), { x: 0, y: 400 }]]);
    const moved = graph(addNode(1, { x: -80, y: 40 }), addNode(2, { x: null, y: null }));

    expect(sameInput(inputOf(model, view, places), inputOf(model, layerView(model, null), places))).toBe(true);
    expect(sameInput(inputOf(model, view, places), inputOf(moved, layerView(moved, null), places))).toBe(false);
  });

  it("has what each line says, and is another once a connection is renamed", () => {
    const named = (name: string) =>
      graph(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 96 }), addEdge(10, 1, 2, { name }));
    const [one, other] = [named("reads"), named("writes")];
    const input = inputOf(one, layerView(one, null), new Map());

    expect(input.lines).toEqual([expect.objectContaining({ says: { name: "reads", ends: "", named: true, small: false } })]);
    expect(sameInput(input, inputOf(other, layerView(other, null), new Map()))).toBe(false);
  });
});

describe("what can be kept", () => {
  const model = graph(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 96 }));
  const input = inputOf(model, layerView(model, null), new Map());
  const shown = { kind: "grid" as const, places: new Map(), input, asked: 0 };
  const before = { viewport: { x: 0, y: 0, zoom: 1 }, focus: null };
  const arranging: Arranging = { kind: "grid", asked: 0, replaced: 0, shown, failed: false, before };

  it("is what is shown of the chosen layout, of the layer as it is", () => {
    expect(canKeep(arranging, input)).toBe(true);
  });

  it("is nothing while another layout is chosen, or none is there yet", () => {
    expect(canKeep({ ...arranging, kind: "force" }, input)).toBe(false);
    expect(canKeep({ ...arranging, shown: null }, input)).toBe(false);
  });

  it("is nothing once the layer says something else than what the layout was worked out from", () => {
    const more = graph(addNode(1, { x: 0, y: 0 }), addNode(2, { x: 0, y: 96 }), addNode(3, { x: 0, y: 192 }));

    expect(canKeep(arranging, inputOf(more, layerView(more, null), new Map()))).toBe(false);
  });
});
