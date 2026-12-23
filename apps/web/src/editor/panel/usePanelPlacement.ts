// When the panel opens, and moving the view so that it covers nothing that was picked.
import type { ReactFlowInstance } from "@xyflow/react";
import { useLayoutEffect, useState } from "react";
import { afterPress, lastPress } from "../press.ts";

// The panel's width, where it stands beside the canvas.
const WIDTH = 320;
const PHONE = "(max-width: 40rem)";
// Longer than a double click or double tap takes.
const SECOND_CLICK = 450;
const MARGIN = 16;

const canvas = () => document.querySelector<HTMLElement>("[data-canvas]");

/** Whether opening the panel would cover the point, which is on the canvas. */
function wouldCover({ x, y }: { x: number; y: number }): boolean {
  const box = canvas()?.getBoundingClientRect();
  if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
  return window.matchMedia?.(PHONE).matches ? y > window.innerHeight / 2 : x > box.right - WIDTH;
}

/**
 * Whether to show the panel for what is wanted in it. It waits for a press to end, so that it does not move the canvas
 * under a drag. On a node, or where it would cover what was pressed, it waits for a second click too.
 * @param now Whether it has been asked for, and is not to wait.
 */
export function usePanelOpen(wanted: boolean, now: boolean): boolean {
  const [open, setOpen] = useState(false);
  if (open && !wanted) setOpen(false);
  if (!open && wanted && now) setOpen(true);
  useLayoutEffect(() => {
    if (!wanted || open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelSecond: (() => void) | undefined;
    const cancel = afterPress(() => {
      const pressed = lastPress();
      // A second click on a node opens it, and one on what the panel would cover must not miss it.
      const again = pressed && (wouldCover(pressed) || document.elementFromPoint?.(pressed.x, pressed.y)?.closest(".react-flow__node"));
      if (!again) return setOpen(true);
      // What was pressed may be pressed again by then, to drag it, and is not to move while it is.
      timer = setTimeout(() => (cancelSecond = afterPress(() => setOpen(true))), SECOND_CLICK);
    });
    return () => {
      cancel();
      clearTimeout(timer);
      cancelSecond?.();
    };
  }, [wanted, open]);
  return open && wanted;
}

/**
 * Moves the view just enough to bring the node out from under the panel, keeping the zoom.
 * @param anywhere Also from out of view on the other sides, for a node that was chosen without being pointed at.
 */
export function reveal(flow: ReactFlowInstance, id: string, anywhere = false): void {
  const node = flow.getInternalNode(id);
  const box = canvas()?.getBoundingClientRect();
  if (!node || !box) return;
  const panel = document.querySelector('[data-slot="side-panel"]')?.getBoundingClientRect();
  // On a phone the panel lies over the bottom of the canvas.
  const bottom = panel && panel.left < box.right && panel.top < box.bottom ? panel.top : box.bottom;
  const { x, y } = node.internals.positionAbsolute;
  const from = flow.flowToScreenPosition({ x, y });
  const to = flow.flowToScreenPosition({ x: x + (node.measured.width ?? 0), y: y + (node.measured.height ?? 0) });
  /** How far to move along one side, never pushing the near edge out in order to bring the far one in. */
  function shift(start: number, end: number, min: number, max: number, near: boolean): number {
    if (end > max - MARGIN) return Math.min(0, Math.max(max - MARGIN - end, min + MARGIN - start));
    if (near && start < min + MARGIN) return min + MARGIN - start;
    return 0;
  }
  const dx = shift(from.x, to.x, box.left, box.right, anywhere);
  const covered = bottom < box.bottom;
  const dy = covered || anywhere ? shift(from.y, to.y, box.top, bottom, anywhere) : 0;
  if (dx === 0 && dy === 0) return;
  const view = flow.getViewport();
  void flow.setViewport({ x: view.x + dx, y: view.y + dy, zoom: view.zoom });
}
