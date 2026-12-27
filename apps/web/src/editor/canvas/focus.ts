// Where the keyboard is left when what had it goes away.
import type { Graph, LayerId } from "@strata/core";
import type { Node, ReactFlowInstance } from "@xyflow/react";
import { useLayoutEffect } from "react";
import type { RefObject } from "react";
import type { StoreApi } from "zustand/vanilla";
import { viewOf } from "../layer.ts";
import type { Target } from "../layer.ts";
import { reveal, revealAll } from "../panel/usePanelPlacement.ts";
import { useEditor } from "./ui.ts";
import type { CanvasUi } from "./ui.ts";

const element = (id: string | undefined) =>
  id === undefined ? null : document.querySelector<HTMLElement>(`.react-flow__node:not(.react-flow__node-away)[data-id="${id}"]`);

/** The node's element, or else the canvas. */
export const focusTarget = (id: string | undefined) =>
  element(id) ?? document.querySelector<HTMLElement>("[data-canvas]");

/**
 * For what may be taken away while it has the focus, as when someone else deletes the thing being typed about: what is
 * typed next was meant for the field, so the focus goes where keys mean no commands.
 */
export function useKeptKeys(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const it = ref.current;
    return () => {
      if (!it?.contains(document.activeElement)) return;
      // Once it is gone, and unless the focus has been put somewhere.
      queueMicrotask(() => {
        if (!it.isConnected) sinkKeys();
      });
    };
  }, [ref]);
}

/**
 * For a panel that stays while rows of its lists come and go, as by an undo or by someone else: when what goes has the
 * focus, the next key would be taken for the canvas. The focus goes to the row after it, or else before it, or else to
 * the panel's close button. Rows are whatever is marked data-row.
 */
export function useKeptRow(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const content = ref.current;
    if (!content) return;
    const rows = () => [...content.querySelectorAll<HTMLElement>("[data-row]")];
    // The row with the focus, and the rows as they were while it was still among them.
    let held: HTMLElement | null = null;
    let around: HTMLElement[] = [];

    function onFocusIn({ target }: FocusEvent): void {
      held = target instanceof HTMLElement && target.matches("[data-row]") ? target : null;
      around = rows();
    }

    function onFocusOut({ target }: FocusEvent): void {
      // A browser may say this of what is being taken away too, which only shows afterwards.
      queueMicrotask(() => {
        if (held === target && held?.isConnected && document.activeElement !== held) held = null;
      });
    }

    const observer = new MutationObserver(() => {
      if (!held) return;
      if (held.isConnected) {
        around = rows();
        return;
      }
      const at = around.indexOf(held);
      held = null;
      // Not if it has been put somewhere since.
      if (document.activeElement !== document.body) return;
      // Not to what stands beside a row, which is for what the row itself names.
      const left = (row: HTMLElement) => row.isConnected && row.dataset.row !== "beside";
      const near = around.slice(at + 1).find(left) ?? around.slice(0, at).findLast(left);
      // Pressing this does the least of anything in the panel.
      const close = content.closest("[data-no-letters]")?.querySelector<HTMLElement>('button[aria-label="Close"]');
      (near ?? close)?.focus();
      sinkKeys();
    });

    content.addEventListener("focusin", onFocusIn);
    content.addEventListener("focusout", onFocusOut);
    observer.observe(content, { childList: true, subtree: true });
    return () => {
      content.removeEventListener("focusin", onFocusIn);
      content.removeEventListener("focusout", onFocusOut);
      observer.disconnect();
    };
  }, [ref]);
}

/** Puts a focus that nothing holds where keys mean no commands. */
export function sinkKeys(): void {
  if (document.activeElement !== document.body) return;
  document.querySelector<HTMLElement>("[data-key-sink]")?.focus({ preventScroll: true });
}

/** The radio of the layout that a preview shows, which is where the keyboard starts in one. */
export const chosenLayout = () => document.querySelector<HTMLElement>("[data-arrange-layouts] [aria-checked=true]");

/**
 * For a dialog's final focus. A dialog gives the focus back only once it has faded out, by which time the person may be
 * elsewhere, and then it stays with them. It is moved here rather than by the dialog, which would take an element that
 * Tab skips, such as the canvas, to mean the first thing inside it.
 * @returns whether the dialog is to choose, there being nowhere to put it.
 */
export function returnFocus(element: HTMLElement | null): boolean {
  const now = document.activeElement;
  if (now && now !== document.body && !now.closest('[data-slot="dialog-popup"]')) return false;
  element?.focus({ preventScroll: true });
  return !element;
}

/**
 * For the final focus of a dialog that was open as a preview ended under it.
 * @returns what the dialog is to do, as returnFocus does, or undefined if no preview ended under it.
 */
export function returnPastPreview(ui: StoreApi<CanvasUi>): boolean | undefined {
  const { outlived } = ui.getState();
  if (!outlived) return undefined;
  ui.setState({ outlived: null });
  const to = outlived.isConnected && outlived !== document.body ? outlived : document.querySelector("[data-canvas]");
  return returnFocus(to as HTMLElement | null);
}

// A name being typed on the canvas, or a field of a dialog: opened since, and not to lose the keyboard.
const TAKEN_SINCE = ".react-flow input, [role=dialog] input";

/** Once it has been drawn, and whatever was closing has given the focus back. */
export function focusNode(id: string | undefined): void {
  const before = document.activeElement;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const now = document.activeElement;
      // The chat's field may have been asked for meanwhile. One that had the keyboard already is being left.
      const asked = now !== before && now?.matches("[data-chat-field]");
      if (!asked && !now?.matches(TAKEN_SINCE)) focusTarget(id)?.focus({ preventScroll: true });
    }),
  );
}

let placing = false;

/** Whether the focus is being given by what places the view itself. */
export const isPlacing = () => placing;

/** Gives a card or line the keyboard without its being brought into view for that: the caller sees to the view. */
function focusPlaced(element: HTMLElement | null | undefined): void {
  placing = true;
  element?.focus({ preventScroll: true });
  placing = false;
}

const WRAPPERS = ".react-flow__node, .react-flow__edge";

/**
 * Gives a card or line the keyboard in the very drawing that first shows it, when the layer was come to for it. Any
 * later, and what was typed meanwhile would be taken for something else. It takes it from nothing that is in use.
 * @param is Whether this is the card or line in question.
 */
export function useArrivalFocus(ref: RefObject<Element | null>, is: (target: Target) => boolean): void {
  const { ui, memory } = useEditor();
  useLayoutEffect(() => {
    if (!ref.current || !memory.claimFocus(is)) return;
    const { naming, connecting, movingInto, asking, searching } = ui.getState();
    const now = document.activeElement;
    const free = !now || now === document.body || now.matches("[data-canvas]");
    if (free && naming === null && connecting === null && movingInto === null && searching === null && !asking) {
      focusPlaced(ref.current.closest<HTMLElement>(WRAPPERS));
    }
  });
}

const lineOf = (graph: Graph, layer: LayerId, hidden: ReadonlySet<string>, edgeId: string) =>
  viewOf(graph, layer, hidden).lines.find(({ edges }) => edges.some(({ id }) => id === edgeId));

/** Gives what is drawn already the keyboard. @returns whether it was there to take it. */
export function focusDrawn(graph: Graph, layer: LayerId, hidden: ReadonlySet<string>, target: Target): boolean {
  // What is only proposed takes no focus.
  if ("proposed" in target) return false;
  const found =
    "node" in target
      ? element(target.node)
      : document.querySelector<HTMLElement>(`.react-flow__edge[data-id="${lineOf(graph, layer, hidden, target.edge)?.id}"]`);
  focusPlaced(found);
  return found !== null;
}

/** Brings the target into view. */
export function show(
  flow: ReactFlowInstance,
  graph: Graph,
  layer: LayerId,
  hidden: ReadonlySet<string>,
  target: Target,
): void {
  // Copies, and the cards that a new connection would join, whichever id each is drawn under.
  if ("proposed" in target) return revealAll(flow, [...target.proposed, ...target.proposed.map((id) => `proposed:${id}`)]);
  if ("node" in target) {
    if (target.with?.length) return revealAll(flow, [target.node, ...target.with]);
    return reveal(flow, target.node, true);
  }
  const line = lineOf(graph, layer, hidden, target.edge);
  if (!line) return;
  revealEnds(flow, line);
}

/** Both ends of a line, as far as they fit, the one it leads to having the last word. */
export function revealEnds(flow: ReactFlowInstance, { sourceId, targetId }: { sourceId: string; targetId: string }): void {
  reveal(flow, sourceId, true);
  reveal(flow, targetId, true);
}

/**
 * The node to go to when `gone` are deleted: the nearest to the first of them among those connected to any, or else
 * among the rest.
 */
export function focusAfter(graph: Graph, gone: readonly string[], drawn: readonly Node[]): string | undefined {
  const going = new Set(gone);
  const from = drawn.find(({ id }) => going.has(id))?.position;
  if (!from) return undefined;
  const connected = new Set(
    [...graph.edges.values()].flatMap(({ sourceId, targetId }) => {
      if (going.has(sourceId)) return [targetId];
      return going.has(targetId) ? [sourceId] : [];
    }),
  );
  // What is outside is not somewhere to be left.
  const left = drawn.filter(({ id, type }) => !going.has(id) && type !== "standIn" && type !== "more" && type !== "ghost");
  const near = left.filter(({ id }) => connected.has(id));
  const distance = ({ position }: Node) => Math.hypot(position.x - from.x, position.y - from.y);
  return (near.length > 0 ? near : left).toSorted((a, b) => distance(a) - distance(b))[0]?.id;
}
