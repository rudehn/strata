import { afterEach, describe, expect, it, vi } from "vitest";
import type { CardNode } from "./elements.ts";
import { openingViewport } from "./opening.ts";

const card = (type: "card" | "standIn", x: number): CardNode => ({
  id: `${type}${x}`,
  type,
  data: { inside: undefined },
  position: { x, y: 0 },
  width: 184,
  height: 64,
});

describe("a phone, where all of a layer will not fit", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("starts at the left edge of what is inside, not of what stands in for the outside", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));

    const view = openingViewport([card("standIn", -600), card("card", 0), card("card", 2000)], {
      width: 390,
      height: 600,
    });

    expect(view.x).toBe(16);
  });
});
