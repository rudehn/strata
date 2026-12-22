// What the canvas is in the middle of, which is no part of the model.
import { createContext, useContext } from "react";
import { createStore } from "zustand/vanilla";
import type { Deletion, Point } from "../actions.ts";
import type { EditorStore } from "../store.ts";

export interface CanvasUi {
  /** The node whose name is being typed. */
  naming: string | null;
  /** The node being connected from, while its picker is open. */
  connecting: string | null;
  /** A deletion waiting to be agreed to. */
  asking: Deletion | null;
  /** Where nodes are while a drag or a held arrow key moves them: not yet part of the model. */
  moving: ReadonlyMap<string, Point>;
}

export function createUi() {
  return createStore<CanvasUi>()(() => ({ naming: null, connecting: null, asking: null, moving: new Map() }));
}

export type UiStore = ReturnType<typeof createUi>;

export const EditorContext = createContext<{ store: EditorStore; ui: UiStore } | null>(null);

export function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("There is no editor here.");
  return editor;
}
