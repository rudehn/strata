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

// A browser may refuse storage, and what is in it may be anything.
/** What is stored, or undefined if storage cannot be read. */
function read(modelId: string): Set<string> | undefined {
  let text: string | null;
  try {
    text = localStorage.getItem(keyOf(modelId));
  } catch {
    return undefined;
  }
  try {
    const stored: unknown = JSON.parse(text ?? "[]");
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

/** One addition or removal, to be made to a set of types. @returns the set given if it changes nothing. */
type Change = (types: ReadonlySet<string>) => ReadonlySet<string>;

const adding =
  (type: string): Change =>
  (types) =>
    types.has(type) ? types : new Set([...types, type]);

const keeping =
  (passes: (type: string) => boolean): Change =>
  (types) => {
    const left = [...types].filter(passes);
    return left.length < types.size ? new Set(left) : types;
  };

function create(modelId: string): StoreApi<HiddenTypes> {
  return createStore<HiddenTypes>()((set, get) => {
    /**
     * Makes the change to what is on screen, and the same change to what is stored, as read just now: another tab may
     * have written there since, whose choice is not this tab's to undo. Open tabs do not follow one another.
     */
    function change(apply: Change): void {
      const stored = read(modelId);
      if (stored) {
        const next = apply(stored);
        if (next !== stored) write(modelId, next);
      }
      const types = apply(get().types);
      if (types !== get().types) set({ types });
    }
    return {
      types: read(modelId) ?? new Set(),
      hide: (type) => change(adding(type)),
      show: (...types) => change(keeping((type) => !types.includes(type))),
      showAll: () => change(keeping(() => false)),
      keep: (present) => change(keeping((type) => present.has(type))),
    };
  });
}

const stores = new Map<string, StoreApi<HiddenTypes>>();

export function hiddenTypes(modelId: string): StoreApi<HiddenTypes> {
  // As the server writes it: an address may have it in capitals.
  const id = modelId.toLowerCase();
  let store = stores.get(id);
  if (!store) stores.set(id, (store = create(id)));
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
