import { describe, expect, it } from "vitest";
import { keptInPlace } from "./keptInPlace.ts";

const key = (item: { id: string }) => item.id;
const list = (...ids: string[]) => ids.map((id) => ({ id }));
const kept = (before: string[], now: string[], held: string | undefined) => {
  const { items, lost } = keptInPlace(list(...before), list(...now), held, key);
  return { items: items.map(key), lost };
};

describe("keeping the held row of a list where it was", () => {
  it("puts it back at its place when others come or go before it", () => {
    expect(kept(["a", "b", "c"], ["new", "a", "b", "c"], "b")).toEqual({ items: ["new", "b", "a", "c"], lost: false });
    expect(kept(["a", "b", "c"], ["b", "c"], "b")).toEqual({ items: ["c", "b"], lost: false });
  });

  it("says when it has gone from the list, which leaves another in its place", () => {
    expect(kept(["a", "b", "c"], ["a", "c"], "b")).toEqual({ items: ["a", "c"], lost: true });
  });

  it("leaves the list as it is with nothing held, or something it never had", () => {
    expect(kept(["a"], ["b", "a"], undefined)).toEqual({ items: ["b", "a"], lost: false });
    expect(kept(["a"], ["b", "a"], "gone")).toEqual({ items: ["b", "a"], lost: false });
  });
});
