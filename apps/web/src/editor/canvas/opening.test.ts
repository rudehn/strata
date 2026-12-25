import { describe, expect, it } from "vitest";
import type { CardNode } from "./elements.ts";
import { openingViewport, READABLE } from "./opening.ts";

const card = (x: number, y = 0, type: "card" | "standIn" = "card"): CardNode => ({
  id: `${type} ${x} ${y}`,
  type,
  data: { inside: undefined },
  position: { x, y },
  width: 184,
  height: 64,
});

const SCREEN = { width: 1000, height: 800 };

/** Where the middle of a card is on screen. */
const onScreen = ({ position }: CardNode, { x, y, zoom }: { x: number; y: number; zoom: number }) => ({
  x: x + (position.x + 92) * zoom,
  y: y + (position.y + 32) * zoom,
});

const whole = (node: CardNode, view: ReturnType<typeof openingViewport>, { width, height }: typeof SCREEN) => {
  const at = onScreen(node, view);
  return at.x - 92 * view.zoom >= 0 && at.x + 92 * view.zoom <= width && at.y - 32 * view.zoom >= 0 && at.y + 32 * view.zoom <= height;
};

describe("how a layer is opened", () => {
  it("shows all of it where that is readable, stand-ins and all", () => {
    const nodes = [card(-600, 0, "standIn"), card(0), card(600)];

    const view = openingViewport(nodes, SCREEN);

    expect(view.zoom).toBeGreaterThanOrEqual(READABLE);
    expect(nodes.filter((node) => !whole(node, view, SCREEN))).toEqual([]);
  });

  it("shows all that is inside where all of it would not be readable", () => {
    const nodes = [card(-3000, 0, "standIn"), card(0), card(1000)];

    const view = openingViewport(nodes, SCREEN);

    expect(view.zoom).toBeGreaterThanOrEqual(READABLE);
    expect(whole(nodes[1]!, view, SCREEN)).toBe(true);
    expect(whole(nodes[2]!, view, SCREEN)).toBe(true);
    expect(whole(nodes[0]!, view, SCREEN)).toBe(false);
  });

  it("otherwise opens at three quarters on the card nearest the middle of what is inside", () => {
    // The stand-in would be nearer the middle, and is not inside.
    const nodes = [card(0), card(2100, 100), card(4000), card(2000, 0, "standIn")];

    const view = openingViewport(nodes, SCREEN);

    expect(view.zoom).toBe(0.75);
    expect(onScreen(nodes[1]!, view)).toEqual({ x: 500, y: 400 });
  });

  it("gives the same picture whatever the order of the cards, also of two as near the middle", () => {
    const nodes = [card(0), card(2000, -100), card(2000, 100), card(4000)];

    expect(openingViewport([...nodes].reverse(), SCREEN)).toEqual(openingViewport(nodes, SCREEN));
  });

  it("keeps clear of what lies over the top and the bottom", () => {
    const nodes = [card(0), card(0, 600)];

    const view = openingViewport(nodes, { ...SCREEN, covered: 100, under: 200 });

    expect(nodes.every((node) => whole(node, view, { width: 1000, height: 600 }))).toBe(true);
    expect(onScreen(nodes[0]!, view).y - 32 * view.zoom).toBeGreaterThanOrEqual(100);
  });
});
