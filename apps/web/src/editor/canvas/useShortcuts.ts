import { useLayoutEffect, useRef } from "react";
import { positionOf } from "./elements.ts";
import type { Commands } from "./commands.ts";
import { useEditor } from "./ui.ts";
import type { Point } from "../actions.ts";
import { layerOf } from "../layer.ts";

// Where typing belongs to something else: a field, or a dialog or menu over the canvas.
const ELSEWHERE = "input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox]";
const FIELD = "input, textarea, [contenteditable]";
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

export function useShortcuts(commands: Commands, places: ReadonlyMap<string, Point>): void {
  const { store, ui, layer } = useEditor();
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);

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
      if (selection.nodes.size === 0 || ui.getState().dragging) return false;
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

    const isStandIn = (id: string) => layerOf(store.getState().graph, id) !== layer;

    /** The stand-in with the keyboard's focus, or else the one node selected: what a letter is about. */
    function chosen(target: Element): string | undefined {
      const focused = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      if (focused && isStandIn(focused)) return focused;
      const { nodes } = store.getState().selection;
      return nodes.size === 1 ? [...nodes][0] : undefined;
    }

    /** What Enter or Space does with the node or edge in focus, or with the one node selected. */
    function open(key: string, target: Element): boolean {
      const { selection, select } = store.getState();
      const node = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      const edge = target.closest<HTMLElement>(".react-flow__edge")?.dataset.id;
      // A stand-in cannot be selected: Enter goes to where its node is.
      if (node && isStandIn(node)) {
        if (key !== "Enter") return false;
        commands.openNode(node);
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
      return event.key === "/" && !target.closest(`${ELSEWHERE}, [data-key-sink]`);
    }

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : document.body;
      const focused = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      const command = event.metaKey || event.ctrlKey;
      // Duplicate is the browser's own shortcut for a bookmark, which it must not get from anywhere in the editor.
      if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "d") {
        if (target.closest(FIELD)) {
          // Ctrl+D is no bookmark on a Mac, and in a field there it deletes the next letter.
          if (event.metaKey || !MAC) event.preventDefault();
          return;
        }
        event.preventDefault();
        if (event.repeat || target.closest(ELSEWHERE) || (focused && isStandIn(focused))) return;
        stop();
        commands.duplicate();
        return;
      }
      if (event.defaultPrevented) return;
      if (asksToSearch(event, target)) {
        // The browser has a search of its own on these keys.
        event.preventDefault();
        // Over a dialog or a menu there is nothing to open, and the key is still not the browser's.
        if (target.closest("[role=dialog], [role=menu]")) return;
        stop();
        commands.search();
        return;
      }
      if (target.closest(ELSEWHERE)) return;
      const onCanvas = target === document.body || target.closest("[data-canvas]") !== null;
      const key = event.key;
      const undoing = command && !event.altKey && key.toLowerCase() === "z";
      // In the panel, or where a field was taken away, letters mean nothing: only undo and redo are asked for.
      if (!undoing && target.closest("[data-no-letters]")) return;
      // These are about the selection, which is not what has the keyboard when a stand-in does.
      const aboutSelection = ["delete", "backspace", "e", "m"].includes(key.toLowerCase()) || key in ARROWS;
      let done = true;

      if (undoing) {
        stop();
        void (event.shiftKey ? commands.redo() : commands.undo());
      } else if (command && !event.altKey && key.toLowerCase() === "a") commands.selectAll();
      else if (command || event.altKey) return;
      else if (aboutSelection && focused && isStandIn(focused)) done = true;
      else if (event.shiftKey && event.code === "Digit1") commands.fit();
      else if (key.toLowerCase() === "n" && !event.repeat) commands.addAtCentre();
      else if (key.toLowerCase() === "e" && !event.repeat) commands.editDetails();
      else if (key.toLowerCase() === "m" && !event.repeat) commands.startMoving();
      else if ((key.toLowerCase() === "c" || key.toLowerCase() === "o") && !event.repeat) {
        const node = chosen(target);
        if (!node) done = false;
        else if (key.toLowerCase() === "c") commands.startConnecting(node);
        else commands.openNode(node);
      } else if (key.toLowerCase() === "u" && !event.repeat) commands.up();
      else if (onCanvas && (key === "Delete" || key === "Backspace")) commands.deleteSelected();
      else if (key === "Escape" && ui.getState().dragging) ui.setState({ dragging: false, moving: new Map() });
      else if (key === "Escape") {
        ui.setState({ details: false });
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
