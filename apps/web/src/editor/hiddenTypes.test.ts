import { applyBatch, emptyGraph } from "@strata/core";
import type { Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hiddenTypes, showChanged } from "./hiddenTypes.ts";

let models = 0;
/** A model no test has had, whose choice is still to be read. */
const fresh = () => `model-${(models += 1)}`;
const key = (model: string) => `strata:hidden-types:${model}`;
const typesOf = (model: string) => [...hiddenTypes(model).getState().types].sort();
const stored = (model: string) => JSON.parse(localStorage.getItem(key(model))!) as string[];

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("which types of connection are hidden", () => {
  it("is kept for each model in this browser", () => {
    const [model, other] = [fresh(), fresh()];

    hiddenTypes(model).getState().hide("power");
    hiddenTypes(model).getState().hide("");
    hiddenTypes(model).getState().hide("data");
    hiddenTypes(model).getState().show("data", "never hidden");

    expect(typesOf(model)).toEqual(["", "power"]);
    expect(typesOf(other)).toEqual([]);
    expect(stored(model).sort()).toEqual(["", "power"]);
  });

  it("is read back, and empty once all are shown", () => {
    const model = fresh();
    localStorage.setItem(key(model), JSON.stringify(["power", ""]));
    expect(typesOf(model)).toEqual(["", "power"]);

    hiddenTypes(model).getState().showAll();

    expect(typesOf(model)).toEqual([]);
    expect(localStorage.getItem(key(model))).toBeNull();
  });

  it("forgets types that no connection has any longer", () => {
    const model = fresh();
    for (const type of ["power", "data", ""]) hiddenTypes(model).getState().hide(type);

    hiddenTypes(model).getState().keep(new Set(["data", "other"]));

    expect(typesOf(model)).toEqual(["data"]);
    expect(stored(model)).toEqual(["data"]);
  });

  it("is the same set until something changes", () => {
    const model = fresh();
    hiddenTypes(model).getState().hide("power");
    const before = hiddenTypes(model).getState().types;

    hiddenTypes(model).getState().hide("power");
    hiddenTypes(model).getState().show("data");
    hiddenTypes(model).getState().keep(new Set(["power"]));

    expect(hiddenTypes(model).getState().types).toBe(before);
  });

  it.each(["{", "null", "7", '"power"', '{"power":true}', '[1,null,{"a":1}]'])("ignores %s in storage", (stored) => {
    const model = fresh();
    localStorage.setItem(key(model), stored);

    expect(typesOf(model)).toEqual([]);
    hiddenTypes(model).getState().hide("power");
    expect(typesOf(model)).toEqual(["power"]);
  });

  it("takes what is text from a list that holds other things too", () => {
    const model = fresh();
    localStorage.setItem(key(model), '["power",3]');

    expect(typesOf(model)).toEqual(["power"]);
  });

  it("works without storage", () => {
    const refuse = () => {
      throw new DOMException("No storage here.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
    const model = fresh();

    hiddenTypes(model).getState().hide("power");
    expect(typesOf(model)).toEqual(["power"]);
    hiddenTypes(model).getState().showAll();
    expect(typesOf(model)).toEqual([]);
  });

  it("shows again the types of the connections a change added or altered, but not of those it removed", () => {
    const graphOf = (operations: Operation[], from = emptyGraph("Shop")) => {
      const result = applyBatch(from, operations);
      if (!result.ok) throw new Error(result.error.message);
      return result;
    };
    const before = graphOf([
      addNode(1),
      addNode(2),
      addEdge(10, 1, 2, { type: "power" }),
      addEdge(11, 1, 2, { type: "data" }),
      addEdge(12, 1, 2, { type: "cooling" }),
    ]).graph;
    const model = fresh();
    for (const type of ["power", "data", "cooling", "fibre"]) hiddenTypes(model).getState().hide(type);
    const change = graphOf(
      [
        { op: "removeEdge", id: id(10) },
        { op: "updateEdge", id: id(11), set: { type: "fibre" } },
        { op: "addEdge", edge: { id: id(13), sourceId: id(2), targetId: id(1), type: "cooling", name: "", properties: {} } },
      ],
      before,
    );

    showChanged(model, change.effects, change.graph);

    expect(typesOf(model)).toEqual(["data", "power"]);
  });
});
