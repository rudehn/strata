import { isMore, positionOf } from "@strata/core";
import type { Point } from "@strata/core";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { Commands } from "./commands.ts";
import { useEditor } from "./ui.ts";
import type { CanvasUi } from "./ui.ts";
import { layerOf } from "../layer.ts";

// Where typing belongs to the thing typed in, a list of choices included.
const TYPED_IN = "input, textarea, select, [contenteditable], [role=listbox]";
const FIELD = "input, textarea, [contenteditable]";
// A dialog or menu that is open, not one that is fading out. The panel is neither, on a phone too.
const OPEN_OVER = "[role=dialog][data-open], [role=alertdialog][data-open], [role=menu][data-open]";
const DIALOG_OR_MENU = "[role=dialog], [role=alertdialog], [role=menu]";
// What closes a dialog or menu, or chooses in it: the same press must not then act on the canvas.
const CLOSING_KEYS = ["Escape", "Enter", " "];
const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);
// What Enter and Space press.
const PRESSABLE = "a, button, [role=button], [role=radio], [role=tab]";
const ARROWS: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const STEP = 8;
const BIG_STEP = 32;
// A held key repeats far more often than this, so a pause this long is the end of the move.
const PAUSE = 600;

/**
 * Enter or Escape held on after it has ended a preview does nothing more, wherever the keyboard has gone back to. Kept
 * from everything, as a button would take Enter for itself.
 */
function useSpentKeys(ui: StoreApi<CanvasUi>): void {
  useEffect(() => {
    // Those whose press was made during a preview. Only a repeat is ever kept back, so a release never seen is no harm.
    const pressed = new Set<string>();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      const previewing = ui.getState().arranging !== null;
      if (!event.repeat) {
        if (previewing) pressed.add(event.key);
        else pressed.delete(event.key);
      } else if (!previewing && pressed.has(event.key)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [ui]);
}

export function useShortcuts(commands: Commands, places: ReadonlyMap<string, Point>): void {
  const { store, ui, layer } = useEditor();
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  useSpentKeys(ui);

  // From the drawing itself, so that no key pressed as a layer appears is lost, and so that a move by held arrow is
  // settled before the next layer lets go of what is in hand.
  useLayoutEffect(() => {
    let nudging = false;

    function stop() {
      if (!nudging) return;
      nudging = false;
      clearTimeout(pause.current);
      commands.settle();
    }

    function nudge(step: Point, by: number): boolean {
      const { graph, selection } = store.getState();
      // The pointer has the nodes while it drags them.
      if (selection.nodes.size === 0 || ui.getState().drag) return false;
      const moving = new Map(ui.getState().moving);
      for (const id of selection.nodes) {
        const node = graph.nodes.get(id);
        if (!node) continue;
        const { x, y } = moving.get(id) ?? positionOf(node, places);
        moving.set(id, { x: x + step.x * by, y: y + step.y * by });
      }
      ui.setState({ moving });
      nudging = true;
      clearTimeout(pause.current);
      pause.current = setTimeout(stop, PAUSE);
      return true;
    }

    /**
     * Whether a dialog or menu is open, or has been asked for and is still to be drawn: what is typed is then meant for
     * it, wherever the keyboard is for the moment.
     */
    function isCovered(): boolean {
      const { connecting, movingInto, searching, asking, showingKeys } = ui.getState();
      const asked = connecting !== null || movingInto !== null || searching !== null || asking || showingKeys;
      return asked || document.querySelector(OPEN_OVER) !== null;
    }

    /** Whether the key is being typed into something, which a field on its way out with its dialog is not. */
    function isTyped(event: KeyboardEvent, target: Element): boolean {
      const over = target.closest(DIALOG_OR_MENU);
      if (over && !over.hasAttribute("data-open")) return CLOSING_KEYS.includes(event.key);
      return over !== null || target.closest(TYPED_IN) !== null;
    }

    /** Whether the card is for what is outside the layer, a "more" card included. */
    const isStandIn = (id: string) => isMore(id) || layerOf(store.getState().graph, id) !== layer;

    /** The node outside the layer that a key is about: the card with the keyboard, or else the one looked at. */
    function outsideOf(target: Element): string | undefined {
      const focused = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      if (focused) return !isMore(focused) && isStandIn(focused) ? focused : undefined;
      const { nodes, edges } = store.getState().selection;
      return nodes.size + edges.size === 0 ? (ui.getState().looking ?? undefined) : undefined;
    }

    /** The node outside that has the keyboard or is looked at, or else the one selected or focused: what a letter is about. */
    function chosen(target: Element): string | undefined {
      const focused = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      // There is no one node to do anything with there.
      if (focused && isMore(focused)) return undefined;
      const outside = outsideOf(target);
      if (outside) return outside;
      const { nodes } = store.getState().selection;
      // With nothing selected, as after a drag from a card's dot, it is the card with the ring round it.
      if (nodes.size === 0) return focused;
      return nodes.size === 1 ? [...nodes][0] : undefined;
    }

    /** What Enter or Space does with the node or edge in focus, or with the one node selected. */
    function open(key: string, target: Element): boolean {
      const { selection, select } = store.getState();
      const node = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      const edge = target.closest<HTMLElement>(".react-flow__edge")?.dataset.id;
      // What a "more" card stands for is listed. Pressed again with Enter, goes into the list.
      if (node && isMore(node)) {
        if (ui.getState().listing !== node) commands.list(node);
        else if (key === "Enter") ui.setState({ entering: true });
      }
      // A node outside cannot be selected: Enter opens it, and Space looks at it, as a click does.
      else if (node && isStandIn(node)) {
        if (key === "Enter") commands.openNode(node);
        else commands.look(node);
      } else if (node && !selection.nodes.has(node)) select({ nodes: new Set([node]), edges: new Set() });
      else if (edge) commands.enterLine(edge, key === "Enter");
      else if (key === "Enter" && selection.nodes.size === 1) commands.rename([...selection.nodes][0]!);
      else return false;
      return true;
    }

    /** Cmd+K, Ctrl+K or a slash. The first two work while typing too, where a slash is a slash. */
    function asksToSearch(event: KeyboardEvent, target: Element): boolean {
      if (event.altKey) return false;
      if (event.metaKey || event.ctrlKey) return !event.shiftKey && event.key.toLowerCase() === "k";
      // Not where a field was taken away: what was meant for it may well hold a slash.
      return event.key === "/" && !isTyped(event, target) && !target.closest("[data-key-sink]");
    }

    /** Undoes or redoes. Asked for in the panel of what that takes away, the keyboard goes back to the canvas. */
    function undo(redo: boolean, target: Element): void {
      const about = target.closest("[data-no-letters]") ? store.getState().selection : null;
      void (redo ? commands.redo() : commands.undo()).then(() => {
        const { graph } = store.getState();
        const gone = about && ([...about.edges].some((id) => !graph.edges.has(id)) || [...about.nodes].some((id) => !graph.nodes.has(id)));
        // A frame on, by when the panel has gone and put the keyboard where no key means anything.
        if (gone) requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true }));
      });
    }

    /** While an arrangement is previewed, the few keys that mean something. The arrows are the layouts' own. */
    function previewKey(event: KeyboardEvent, target: Element): void {
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey || event.altKey) {
        // Not the browser's either, which would undo in a field or select the words of the page.
        if (!event.altKey && (key === "z" || key === "a")) event.preventDefault();
        return;
      }
      const onCanvas = target === document.body || target.closest("[data-canvas]") !== null;
      const keeps = target.closest("[data-arrange-layouts]") !== null || (onCanvas && !target.closest(PRESSABLE));
      if (key === "escape" || (key === "l" && !event.repeat)) commands.cancelArranging();
      else if (event.shiftKey && event.code === "Digit1") commands.fit();
      else if (key === "?" && !target.closest("[data-key-sink]")) ui.setState({ showingKeys: true });
      else if (key === "a" && !event.repeat) commands.ask();
      // Going to another layer ends the preview, as it does by the breadcrumbs.
      else if (key === "u" && !event.repeat) commands.up();
      else if (key === "enter" && keeps) {
        if (!event.repeat) commands.keepArrangement();
      } else return;
      event.preventDefault();
    }

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : document.body;
      const focused = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      // The keyboard is on the button that opens what is only proposed, about which no key does anything.
      const onProposed = target.closest(".react-flow__node-ghost") !== null;
      const command = event.metaKey || event.ctrlKey;
      const previewing = ui.getState().arranging !== null;
      // Duplicate is the browser's own shortcut for a bookmark, which it must not get from anywhere in the editor.
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "d") {
        if (target.closest(FIELD)) {
          // Ctrl+D is no bookmark on a Mac, and in a field there it deletes the next letter.
          if (event.metaKey || !MAC) event.preventDefault();
          return;
        }
        event.preventDefault();
        if (event.repeat || previewing || isCovered() || isTyped(event, target) || onProposed) return;
        const outside = outsideOf(target);
        if (outside) return commands.sayOutside(outside);
        // A "more" card has the keyboard, which is not what is selected.
        if (focused && isStandIn(focused)) return;
        stop();
        commands.duplicate();
        return;
      }
      // The radios of the layouts take Enter for themselves, to which it means nothing.
      if (event.defaultPrevented && !(event.key === "Enter" && target.closest("[data-arrange-layouts]"))) return;
      if (asksToSearch(event, target)) {
        // The browser has a search of its own on these keys.
        event.preventDefault();
        // Over a dialog or a menu there is nothing to open, and the key is still not the browser's.
        if (isCovered()) return;
        stop();
        commands.search();
        return;
      }
      const undoing = command && !event.altKey && event.key.toLowerCase() === "z";
      // A field with nothing in it to take back leaves the key to the model, as one just come to for a new connection.
      const passed = undoing && target.closest("[data-untouched]") !== null;
      if (isCovered() || (isTyped(event, target) && !passed)) return;
      const onCanvas = target === document.body || target.closest("[data-canvas]") !== null;
      const key = event.key;
      // The list of shortcuts, which the panel has no use of its own for.
      const asking = key === "?" && !command && !target.closest("[data-key-sink]");
      // In the panel, or where a field was taken away, letters mean nothing: only undo and redo are asked for.
      if (!undoing && !asking && target.closest("[data-no-letters]")) return;
      if (previewing) return previewKey(event, target);
      // These are about the selection, which is not what has the keyboard when a card for outside does.
      const aboutSelection = ["delete", "backspace", "e", "m"].includes(key.toLowerCase()) || key in ARROWS;
      const outside = outsideOf(target);
      const removes = key === "m" || key === "M" || (onCanvas && (key === "Delete" || key === "Backspace"));
      // Its details can be edited, so E goes into them once it is looked at.
      const editsLooked = key.toLowerCase() === "e" && outside !== undefined && outside === ui.getState().looking;
      let done = true;

      if (undoing) {
        stop();
        undo(event.shiftKey, target);
      } else if (asking) ui.setState({ showingKeys: true });
      else if (command && !event.altKey && key.toLowerCase() === "a") commands.selectAll();
      else if (command || event.altKey) return;
      else if (removes && outside && !onProposed) {
        if (!event.repeat) commands.sayOutside(outside);
      } else if (aboutSelection && !editsLooked && (onProposed || outside || (focused && isStandIn(focused)))) done = true;
      else if (event.shiftKey && event.code === "Digit1") commands.fit();
      else if (key.toLowerCase() === "n" && !event.repeat) commands.addAtCentre();
      else if (key.toLowerCase() === "l" && !event.repeat) commands.arrange();
      else if (key.toLowerCase() === "a" && !event.repeat) done = commands.ask();
      else if (key.toLowerCase() === "e" && !event.repeat) commands.editDetails();
      else if (key.toLowerCase() === "m" && !event.repeat) commands.startMoving();
      else if ((key.toLowerCase() === "c" || key.toLowerCase() === "o") && !event.repeat) {
        const node = onProposed ? undefined : chosen(target);
        if (!node) done = false;
        else if (key.toLowerCase() === "c") commands.startConnecting(node);
        else commands.openNode(node);
      } else if (key.toLowerCase() === "u" && !event.repeat) commands.up();
      else if (onCanvas && (key === "Delete" || key === "Backspace")) commands.deleteSelected();
      else if (key === "Escape" && ui.getState().drag) ui.setState({ drag: null, moving: new Map() });
      else if (key === "Escape") {
        ui.setState({ details: false, listing: null, looking: null });
        store.getState().select({ nodes: new Set(), edges: new Set() });
      }
      else if (onCanvas && ARROWS[key]) done = nudge(ARROWS[key], event.shiftKey ? BIG_STEP : STEP);
      else if (onCanvas && (key === "Enter" || key === " ") && !target.closest(PRESSABLE)) done = open(key, target);
      else return;

      if (done) event.preventDefault();
    }

    function onKeyUp(event: KeyboardEvent) {
      if (ARROWS[event.key]) stop();
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stop);
      stop();
    };
  }, [commands, layer, places, store, ui]);
}
