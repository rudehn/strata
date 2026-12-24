// What the canvas is in the middle of, which is no part of the model.
import type { LayerId } from "@strata/core";
import { createContext, useContext } from "react";
import { createStore } from "zustand/vanilla";
import type { Point } from "../actions.ts";
import type { hiddenTypes } from "../hiddenTypes.ts";
import type { Memory } from "../layer.ts";
import type { EditorStore } from "../store.ts";

export interface CanvasUi {
  /** The node whose name is being typed. */
  naming: string | null;
  /** The node being connected from, while its picker is open. */
  connecting: string | null;
  /** The nodes being moved into another, while its picker is open. */
  movingInto: readonly string[] | null;
  /** Whether a deletion of the selection is waiting to be agreed to. */
  asking: boolean;
  /** While search is open, where the keyboard was when it was asked for. */
  searching: { from: Element | null } | null;
  /** Where nodes are while a drag or a held arrow key moves them: not yet part of the model. */
  moving: ReadonlyMap<string, Point>;
  /** Whether the pointer is moving nodes. */
  dragging: boolean;
  /** While it is: the card the drag is measured by, and where each card was when it began. */
  drag: { lead: string; from: ReadonlyMap<string, Point> } | null;
  /** Whether the model's name and description were asked for, which shows them while nothing is selected. */
  details: boolean;
  /** Set to have the panel take the keyboard, as soon as it is there. */
  entering: boolean;
  /** The edge that has the keyboard's focus. */
  focusedEdge: string | null;
  /** The node a connection being drawn would end on. */
  target: string | null;
}

/** With nothing in hand. */
export const resting = (): CanvasUi => ({
  naming: null,
  connecting: null,
  movingInto: null,
  asking: false,
  searching: null,
  moving: new Map(),
  dragging: false,
  drag: null,
  details: false,
  entering: false,
  focusedEdge: null,
  target: null,
});

export function createUi() {
  return createStore<CanvasUi>()(resting);
}

export type UiStore = ReturnType<typeof createUi>;

export interface Editor {
  store: EditorStore;
  ui: UiStore;
  modelId: string;
  /** The node that is open, or null for the top of the model. */
  layer: LayerId;
  memory: Memory;
  /** The types of connection that are not drawn. */
  hidden: ReturnType<typeof hiddenTypes>;
}

export const EditorContext = createContext<Editor | null>(null);

export function useEditor() {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("There is no editor here.");
  return editor;
}
