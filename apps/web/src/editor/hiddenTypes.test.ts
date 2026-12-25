import { applyBatch, emptyGraph } from "@strata/core";
import type { Operation } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deletionOf, duplicate } from "./actions.ts";
import { MODEL, modelServer } from "./fakeModelServer.ts";
import { hiddenTypes, showChanged } from "./hiddenTypes.ts";
import { createEditorStore } from "./store.ts";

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
        { op: "addEdge", edge: { id: id(13), sourceId: id(2), targetId: id(1), type: "cooling", name: "", color: null, pattern: null, properties: {} } },
      ],
      before,
    );

    showChanged(model, change.effects, change.graph);

    expect(typesOf(model)).toEqual(["data", "power"]);
  });
});

describe("what a person's changes show again", () => {
  // Node 1 sends power to node 2, and node 2 to node 3.
  const made = applyBatch(emptyGraph("Shop"), [
    addNode(1),
    addNode(2),
    addNode(3),
    addEdge(10, 1, 2, { type: "power" }),
    addEdge(11, 2, 3, { type: "power" }),
  ]);
  if (!made.ok) throw new Error(made.error.message);
  const open = () => {
    const server = modelServer(made.graph);
    const store = createEditorStore(server.document(), server.client().api, () => {});
    hiddenTypes(MODEL).getState().showAll();
    return store;
  };
  const hide = () => hiddenTypes(MODEL).getState().hide("power");
  const isHidden = () => hiddenTypes(MODEL).getState().types.has("power");

  it("is not the connections that a duplicate copies, nor those its redo brings back", async () => {
    const store = open();
    hide();

    duplicate(store, [id(1), id(2)]);
    expect(store.getState().graph.edges.size).toBe(3);
    expect(isHidden()).toBe(true);

    await store.getState().undo();
    await store.getState().redo();
    expect(store.getState().graph.edges.size).toBe(3);
    expect(isHidden()).toBe(true);
    store.dispose();
  });

  it("is not those that come back with their node, by undo or by redo", async () => {
    const store = open();
    hide();
    const nodes = new Set([id(2)]);
    store.getState().edit("Delete", deletionOf(store.getState().graph, { nodes, edges: new Set() })!.operations);
    expect(store.getState().graph.edges.size).toBe(0);

    await store.getState().undo();
    expect(store.getState().graph.edges.size).toBe(2);
    expect(isHidden()).toBe(true);

    await store.getState().redo();
    await store.getState().undo();
    expect(isHidden()).toBe(true);
    store.dispose();
  });

  it("is one that comes back by itself", async () => {
    const store = open();
    store.getState().edit("Delete connection", [{ op: "removeEdge", id: id(10) }]);
    hide();

    await store.getState().undo();

    expect(isHidden()).toBe(false);
    store.dispose();
  });

  it("is one given its type back", async () => {
    const store = open();
    store.getState().edit("Retype", [{ op: "updateEdge", id: id(10), set: { type: "data" } }]);
    hide();

    await store.getState().undo();

    expect(isHidden()).toBe(false);
    store.dispose();
  });
});

describe("a choice that another tab also writes to", () => {
  const elsewhere = (model: string, types: string[]) => localStorage.setItem(key(model), JSON.stringify(types));

  it("alters what is stored by the one type changed, and what is shown here by that one only", () => {
    const model = fresh();
    hiddenTypes(model).getState().hide("data");
    elsewhere(model, ["data", "cabling"]);

    hiddenTypes(model).getState().hide("power");
    expect(stored(model).sort()).toEqual(["cabling", "data", "power"]);
    expect(typesOf(model)).toEqual(["data", "power"]);

    hiddenTypes(model).getState().show("data");
    expect(stored(model).sort()).toEqual(["cabling", "power"]);
    expect(typesOf(model)).toEqual(["power"]);
  });

  it("shows for good what is made or chosen here, hidden elsewhere or not", () => {
    const model = fresh();
    expect(typesOf(model)).toEqual([]);
    elsewhere(model, ["cabling", "power"]);

    hiddenTypes(model).getState().show("cabling");

    expect(stored(model)).toEqual(["power"]);
    expect(typesOf(model)).toEqual([]);
  });

  it("forgets only what the model has no connection of, leaving the rest of what is stored", () => {
    const model = fresh();
    hiddenTypes(model).getState().hide("gone");
    elsewhere(model, ["gone", "cabling"]);

    hiddenTypes(model).getState().keep(new Set(["cabling"]));

    expect(stored(model)).toEqual(["cabling"]);
    expect(typesOf(model)).toEqual([]);
  });

  it("is one choice however the model's id is written", () => {
    expect(hiddenTypes("ABC-1")).toBe(hiddenTypes("abc-1"));
  });
});
