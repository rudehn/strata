// Which types of connection are not drawn: a choice of view, kept in this browser for each model and no part of it.
import type { Effect, Graph } from "@strata/core";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";

export interface HiddenTypes {
  /** The hidden types, "" standing for none. The same set until it changes. */
  types: ReadonlySet<string>;
  hide: (type: string) => void;
  show: (...types: string[]) => void;
  showAll: () => void;
  /**
   * Forgets every type that is not among these, which are the ones in the model. For when a model is opened: until it is
   * left, Undo can give it back a type it has lost, which is then to be hidden as it was.
   */
  keep: (present: ReadonlySet<string>) => void;
}

const keyOf = (modelId: string) => `strata:hidden-types:${modelId}`;

// A browser may refuse storage, and what is in it may be anything. The choice then holds while the page is open.
function read(modelId: string): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(keyOf(modelId)) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((type) => typeof type === "string") : []);
  } catch {
    return new Set();
  }
}

function write(modelId: string, types: ReadonlySet<string>): void {
  try {
    if (types.size === 0) localStorage.removeItem(keyOf(modelId));
    else localStorage.setItem(keyOf(modelId), JSON.stringify([...types]));
  } catch {
    // Nothing to be done, and nothing lost that matters.
  }
}

function create(modelId: string): StoreApi<HiddenTypes> {
  return createStore<HiddenTypes>()((set, get) => {
    function change(types: Set<string>): void {
      write(modelId, types);
      set({ types });
    }
    /** Keeps those that pass, and changes nothing if all do. */
    function filter(passes: (type: string) => boolean): void {
      const { types } = get();
      const left = [...types].filter(passes);
      if (left.length < types.size) change(new Set(left));
    }
    return {
      types: read(modelId),
      hide: (type) => {
        if (!get().types.has(type)) change(new Set([...get().types, type]));
      },
      show: (...types) => filter((type) => !types.includes(type)),
      showAll: () => filter(() => false),
      keep: (present) => filter((type) => present.has(type)),
    };
  });
}

const stores = new Map<string, StoreApi<HiddenTypes>>();

export function hiddenTypes(modelId: string): StoreApi<HiddenTypes> {
  let store = stores.get(modelId);
  if (!store) stores.set(modelId, (store = create(modelId)));
  return store;
}

/**
 * Shows again the types of the connections that a change of this person's makes or alters, an undo or a redo included,
 * so that nothing they do vanishes as they do it. One that comes along with a node, as with a duplicate or a deletion
 * taken back, is not such a one: it was hidden before, and stays so.
 * @param graph The model with the change made.
 */
export function showChanged(modelId: string, effects: readonly Effect[], graph: Graph): void {
  // A node or connection that the change added has nothing before it.
  const added = new Set(effects.flatMap((effect) => (!("field" in effect) && effect.before === null ? [effect.id] : [])));
  const types = effects.flatMap((effect) => {
    const edge = effect.entity === "edge" ? graph.edges.get(effect.id) : undefined;
    const along = edge && added.has(edge.id) && (added.has(edge.sourceId) || added.has(edge.targetId));
    return edge && !along ? [edge.type] : [];
  });
  if (types.length > 0) hiddenTypes(modelId).getState().show(...types);
}
