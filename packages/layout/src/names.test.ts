import { describe, expect, it } from "vitest";
import type { Point, Rect } from "@strata/core";
import { rowsOf } from "@strata/core/drawing";
import type { Label, Named } from "@strata/core/drawing";
import { faultsOf } from "./names.ts";
import type { Drawn, Faults } from "./names.ts";

const NONE: Faults = { hidden: 0, cut: 0, ends: 0, cards: 0, names: 0, heads: 0, through: 0, near: 0 };

/** A line straight from one point to another, with no arrowhead to speak of unless one is given. */
function drawn(id: string, from: Point, to: Point, head: Rect = { x: -999, y: -999, width: 0, height: 0 }): Drawn {
  const points = Array.from({ length: 25 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / 24, y: from.y + ((to.y - from.y) * i) / 24 }));
  return { id, points, head };
}

const named = (id: string, name: string, ends = ""): Named => ({
  id,
  sourceId: "a",
  targetId: "b",
  offset: 0,
  ...rowsOf(name, ends, true),
});

/** A label of one row, its middle there. */
const label = (x: number, y: number, width = 80, more: Partial<Label> = {}): Label => ({ x, y, width, lines: 1, ends: false, ...more });

const level = drawn("1", { x: 0, y: 100 }, { x: 400, y: 100 });

function faults(labels: Label[], { lines = [level], boxes = [] as Rect[], says = labels.map((_, i) => named(`${i + 1}`, "reads")) } = {}) {
  return faultsOf(lines, boxes, says, new Map(labels.map((each, i) => [says[i]!.id, each])));
}

describe("what is wrong with the names of an arrangement", () => {
  it("is nothing with a name on its own line, clear of all else", () => {
    expect(faults([label(200, 100)])).toEqual(NONE);
  });

  it("counts a name that there was no room for", () => {
    expect(faults([label(200, 100, 0)])).toEqual({ ...NONE, hidden: 1 });
  });

  it("counts a name that is cut short, and not one that takes a second line", () => {
    const says = [named("1", "reads the whole catalogue")];

    expect(faults([label(200, 100, 60)], { says })).toEqual({ ...NONE, cut: 1 });
    expect(faults([label(200, 100, 120, { lines: 2 })], { says })).toEqual(NONE);
  });

  it("counts where the line ends being left out", () => {
    const says = [named("1", "reads", "to Ledger")];

    expect(faults([label(200, 100)], { says })).toEqual({ ...NONE, ends: 1 });
    expect(faults([label(200, 100, 80, { ends: true })], { says })).toEqual(NONE);
  });

  it("counts a card, another name and an arrowhead that a name covers", () => {
    expect(faults([label(200, 130)], { boxes: [{ x: 180, y: 136, width: 100, height: 64 }] })).toEqual({ ...NONE, cards: 1 });
    expect(faults([label(200, 100), label(230, 105)]).names).toBe(1);
    const headed = drawn("2", { x: 0, y: 300 }, { x: 400, y: 300 }, { x: 236, y: 96, width: 10, height: 10 });
    expect(faults([label(200, 100)], { lines: [level, headed] })).toEqual({ ...NONE, heads: 1 });
  });

  it("counts another line that runs through a name, on or beside its own line", () => {
    const across = drawn("2", { x: 210, y: 0 }, { x: 210, y: 200 });

    expect(faults([label(200, 100)], { lines: [level, across] })).toEqual({ ...NONE, through: 1 });
    expect(faults([label(200, 120)], { lines: [level, across] })).toEqual({ ...NONE, through: 1 });
  });

  it("counts another line that is closer to a name than is clear", () => {
    // The box ends at 240, the other line runs at 244.
    const beside = drawn("2", { x: 244, y: 0 }, { x: 244, y: 200 });
    const further = drawn("2", { x: 260, y: 0 }, { x: 260, y: 200 });

    expect(faults([label(200, 100)], { lines: [level, beside] })).toEqual({ ...NONE, near: 1 });
    expect(faults([label(200, 100)], { lines: [level, further] })).toEqual(NONE);
  });
});
