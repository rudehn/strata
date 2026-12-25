import { describe, expect, it } from "vitest";
import { routerOf } from "./routers.ts";

describe("the routers of the layers visited", () => {
  it("are given again on coming back, each model's its own", () => {
    const [model, other] = [{}, {}];
    const top = routerOf(model, null);

    expect(routerOf(model, "a")).not.toBe(top);
    expect(routerOf(model, null)).toBe(top);
    expect(routerOf(other, null)).not.toBe(top);
  });

  it("are no more than eight to a model, those of the layers left longest ago going first", () => {
    const model = {};
    const [top, first] = [routerOf(model, null), routerOf(model, "0")];
    for (let i = 1; i < 7; i++) routerOf(model, `${i}`);
    routerOf(model, null);
    routerOf(model, "7");

    expect(routerOf(model, null)).toBe(top);
    expect(routerOf(model, "0")).not.toBe(first);
  });
});
