import { LIMITS } from "@strata/core";
import type { Operation } from "@strata/core";
import { addNode } from "@strata/core/testFixtures";
import { describe, expect, it } from "vitest";
import { fits } from "./batchSize.ts";

const bytes = (operations: Operation[]) => new TextEncoder().encode(JSON.stringify(operations)).length;

/** Nodes whose descriptions fill about this much of a request. */
const filling = (share: number, letter = "d") =>
  Array.from({ length: Math.ceil((LIMITS.requestBytes * share) / 10_000 / new TextEncoder().encode(letter).length) }, (_, n) =>
    addNode(n + 1, { description: letter.repeat(10_000) }),
  );

describe("whether the server takes a batch for its size", () => {
  it("counts operations as the server does", () => {
    const most = Array.from({ length: LIMITS.batch }, (_, n) => addNode(n + 1));

    expect(fits(most)).toBe(true);
    expect(fits([...most, addNode(LIMITS.batch + 1)])).toBe(false);
  });

  it("counts the bytes of the request, however few the operations", () => {
    for (const letter of ["d", "é", "\u0001"]) {
      const small = filling(0.1, letter);
      const near = filling(0.9, letter).slice(0, Math.floor((0.9 * small.length * LIMITS.requestBytes) / 10 / bytes(small)) * 10);

      expect(fits(near), "fits").toBe(true);
      expect(bytes(near)).toBeLessThan(LIMITS.requestBytes);
    }
    expect(fits(filling(1.01))).toBe(false);
    expect(fits(filling(1.01, "é"))).toBe(false);
  });
});
