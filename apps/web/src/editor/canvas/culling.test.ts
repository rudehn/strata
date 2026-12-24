import { describe, expect, it } from "vitest";
import type { Rect } from "./edgePaths.ts";
import { cardsInView, linesInView } from "./culling.ts";
import type { CardNode, LineEdge } from "./elements.ts";

const card = (id: string, x: number, y: number, more: Partial<CardNode> = {}): CardNode => (({
  id,
  data: {},
  position: { x, y },
  width: 184,
  height: 64,
  ...more,
}) as CardNode);
const line = (id: string, source: string, target: string, bend = 0, more: Partial<LineEdge> = {}): LineEdge => ({
  id,
  source,
  target,
  data: { words: { main: "", ends: "", named: false, whole: { main: "", ends: "" } }, from: "", to: "", offset: 0, ...(bend !== 0 && { route: { bend, gaps: [] } }) },
  ...more,
});

const BOXES = new Map<string, Rect>([
  ["a", { x: 0, y: 0, width: 184, height: 64 }],
  ["b", { x: 640, y: 0, width: 184, height: 64 }],
  ["c", { x: 0, y: 2000, width: 184, height: 64 }],
]);
// Just below the two cards in a row.
const BELOW: Rect = { x: 0, y: 72, width: 900, height: 400 };
const none = () => false;

describe("what is drawn of a large layer", () => {
  it("leaves out cards out of view, but for those in hand", () => {
    const nodes = [card("a", 0, 0), card("b", 640, 0), card("c", 0, 2000, { selected: true })];

    const drawn = cardsInView(nodes, BELOW, (node) => node.selected === true);

    expect(drawn.map(({ id, hidden }) => [id, hidden === true])).toEqual([["a", true], ["b", true], ["c", false]]);
    expect(drawn[2]).toBe(nodes[2]);
    // The same object for the same, so that React Flow leaves it alone.
    expect(cardsInView(nodes, BELOW, none)[0]).toBe(drawn[0]);
  });

  it("draws a card out of view that only ends a line as a bare end, with nothing to see or reach", () => {
    const nodes = [card("a", 0, 0), card("c", 0, 2000), card("d", 0, 4000, { selected: true })];

    const drawn = cardsInView(nodes, BELOW, (node) => node.selected === true, new Set(["a", "c", "d"]));

    expect(drawn.map(({ type, hidden }) => [type, hidden === true])).toEqual([["away", false], ["away", false], [undefined, false]]);
    expect(drawn[1]).toMatchObject({ id: "c", position: { x: 0, y: 2000 }, width: 184, focusable: false, selectable: false });
    expect(cardsInView(nodes, BELOW, none, new Set(["c"]))[1]).toBe(drawn[1]);
  });

  it("keeps a line whose bend is in view, though neither card is", () => {
    // Bowed 48 px down from a line along y = 32, or up: one of the two is in view.
    const down = line("down", "a", "b", 48);
    const up = line("up", "a", "b", -48);

    expect(linesInView([down, up, line("straight", "a", "b")], BOXES, BELOW, none)).toEqual([down]);
  });

  it("keeps loops by where they stand, and lines in hand wherever they are", () => {
    const loop = line("loop", "c", "c");
    const held = line("held", "a", "b", 0, { selected: true });
    const above: Rect = { x: 0, y: 1960, width: 200, height: 20 };

    expect(linesInView([loop, held], BOXES, above, (edge) => edge.selected === true)).toEqual([loop, held]);
    expect(linesInView([loop, held], BOXES, above, none)).toEqual([loop]);
  });
});
