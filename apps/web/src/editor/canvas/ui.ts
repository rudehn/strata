// What the canvas is in the middle of, which is no part of the model.
import type { LayerId, MoreId, Point } from "@strata/core";
import type { Viewport } from "@xyflow/react";
import { createContext, useContext } from "react";
import { createStore } from "zustand/vanilla";
import type { Arranging } from "../arrange/preview.ts";
import type { hiddenTypes } from "../hiddenTypes.ts";
import type { Memory, Scrolled, Step } from "../layer.ts";
import type { EditorStore, Selection } from "../store.ts";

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
  /** While the pointer is moving nodes: the card the drag is measured by, and where each card was when it began. */
  drag: { lead: string; from: ReadonlyMap<string, Point> } | null;
  /** What the panel lists that is not selected: what is behind a "more" card, or what the layer does not draw. */
  listing: MoreId | "own" | null;
  /** The long list of connections that was asked for in full, named by what it is of. */
  full: string | null;
  /** The node outside the layer whose card was looked at: the panel shows it, though it is not selected. */
  looking: string | null;
  /**
   * The connection that was gone to and is one of those of a line, now selected. It is marked in the panel's list for
   * as long as `among` is what is selected, and takes the keyboard if the keyboard led there.
   */
  sought: { edge: string; among: ReadonlySet<string>; focus: boolean } | null;
  /** Whether the model's name and description were asked for, which shows them while nothing is selected. */
  details: boolean;
  /** Set to have the panel take the keyboard, as soon as it is there. */
  entering: boolean;
  /** Set on coming to a layer with something selected, for the panel to open before the layer is fitted to its room. */
  arrived: boolean;
  /** Set on coming back to a step, whose view nothing is to move until the person does something. */
  asLeft: boolean;
  /** How far the panel is scrolled. Noted as it goes, as under the chat there is nothing to ask. */
  scrolled: Scrolled | null;
  /** The step last come back to, whose scroll the panel is to take. */
  restored: Step | null;
  /** A connection just made, both ends of which are to be brought into view once the panel has taken its room. */
  made: string | null;
  /** The preview of an arrangement, while there is one. */
  arranging: Arranging | null;
  /**
   * Where the view is going back to after a preview, until it is there or something else moves it. It is what there is
   * to keep of the view meanwhile.
   */
  returning: Viewport | null;
  /**
   * Where the keyboard was before a preview that ended under a dialog, for the dialog to give it back to: what it was
   * opened from may have been the preview's.
   */
  outlived: Element | null;
  /** Whether the list of shortcuts is open. */
  showingKeys: boolean;
  /** The edge that has the keyboard's focus. */
  focusedEdge: string | null;
  /** The node a connection being drawn would end on. */
  target: string | null;
  /** Which side of the panel was chosen, where there is a chat. "chat" keeps the panel open. */
  tab: "details" | "chat";
  /** Set to have the chat's field take the keyboard, as soon as it is there. */
  chatFocus: boolean;
  /** The selection that was chosen to be left out of messages, until another takes its place. */
  aboutLeftOut: Selection | null;
}

/**
 * The marks whose row has been brought into view, or was come back to with the panel scrolled as it was left. A row
 * drawn again, as from under the chat, does not move the panel.
 */
export const broughtIntoView = new WeakSet<NonNullable<CanvasUi["sought"]>>();

/** With nothing in hand. */
export const resting = (): CanvasUi => ({
  naming: null,
  connecting: null,
  movingInto: null,
  asking: false,
  searching: null,
  moving: new Map(),
  drag: null,
  listing: null,
  full: null,
  looking: null,
  sought: null,
  details: false,
  entering: false,
  arrived: false,
  asLeft: false,
  scrolled: null,
  restored: null,
  made: null,
  arranging: null,
  returning: null,
  outlived: null,
  showingKeys: false,
  focusedEdge: null,
  target: null,
  tab: "details",
  chatFocus: false,
  aboutLeftOut: null,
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
