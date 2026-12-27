// When the panel opens, and moving the view so that it covers nothing that was picked.
import { getNodesBounds, getViewportForBounds } from "@xyflow/react";
import type { ReactFlowInstance } from "@xyflow/react";
import { useLayoutEffect, useState } from "react";
import { MIN_ZOOM } from "../canvas/elements.ts";
import { FIT } from "../canvas/fit.ts";
import { cardOf, everyCard } from "../canvas/everyCard.ts";
import type { Size } from "../canvas/opening.ts";
import { afterPress, lastPress } from "../press.ts";
import { isPhone } from "../../lib/phone.ts";

// The panel's width, where it stands beside the canvas.
const WIDTH = 320;
// As long as a double click or double tap may take where the system allows the usual half a second. It is counted from
// the first one lifting, so a second that comes down within that of the first coming down is always in time.
const SECOND_CLICK = 500;
const MARGIN = 16;

const canvas = () => document.querySelector<HTMLElement>("[data-canvas]");

/** Whether opening the panel would cover the point, which is on the canvas. */
function wouldCover({ x, y }: { x: number; y: number }): boolean {
  const box = canvas()?.getBoundingClientRect();
  if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
  // With the margin, as a node that near is moved aside by what reveal does, from under a second click.
  return isPhone() ? y > window.innerHeight / 2 : x > box.right - WIDTH - MARGIN;
}

/**
 * Whether to show the panel for what is wanted in it. It waits for a press to end, so that it does not move the canvas
 * under a drag, and where it would cover what was pressed it waits for a second click too.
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
      if (!pressed || !wouldCover(pressed)) return setOpen(true);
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
 * How much of the top of the canvas is lain over: by the alert about lost changes and the notes of what the layer does
 * not show, which stand one under the other.
 */
export const coveredTop = () => document.querySelector<HTMLElement>("[data-over-canvas]")?.offsetHeight ?? 0;

/** How long the view takes to move to another: no time at all where less motion is asked for. */
export const viewMoveTime = () => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 200);

/** Shows all of the model, clear of what lies over the canvas. */
export function fitAll(flow: ReactFlowInstance): void {
  const sight = inSight();
  const cards = everyCard();
  if (!sight || cards.length === 0) return;
  const { box, top, bottom } = sight;
  const bounds = getNodesBounds([...cards]);
  const view = getViewportForBounds(bounds, box.width, bottom - top, MIN_ZOOM, FIT.maxZoom, FIT.padding);
  void flow.setViewport({ ...view, y: view.y + top - box.top }, { duration: viewMoveTime() });
}

/** How much of the canvas there is, and of that what lies over its top and its bottom. */
export function roomOnCanvas(element: HTMLElement): Size {
  const { clientWidth: width, clientHeight: height } = element;
  const sight = inSight();
  return { width, height, covered: coveredTop(), under: sight ? sight.box.bottom - sight.bottom : 0 };
}

/**
 * The canvas, and what of it can be seen from top to bottom: on a phone the panel lies over the bottom of it, the bar of
 * an arrangement being previewed over that too, and the alert about lost changes and the layer's notes over the top.
 */
function inSight(): { box: DOMRect; top: number; bottom: number } | undefined {
  const box = canvas()?.getBoundingClientRect();
  if (!box) return undefined;
  // One that is put away, as on a phone during a preview, covers nothing.
  const sheet = document.querySelector('[data-slot="side-panel"]');
  const panel = sheet && getComputedStyle(sheet).visibility !== "hidden" ? sheet.getBoundingClientRect() : undefined;
  const above = panel && panel.left < box.right && panel.top < box.bottom ? panel.top : box.bottom;
  const bar = document.querySelector("[data-arrange-bar]")?.getBoundingClientRect();
  return { box, top: box.top + coveredTop(), bottom: Math.min(above, bar?.top ?? above) };
}

/** Where these nodes are on the canvas and on the screen, and whether all of them can be seen. */
function sighted(flow: ReactFlowInstance, ids: readonly string[]) {
  const sight = inSight();
  const nodes = ids.flatMap((id) => cardOf(id) ?? []);
  if (!sight || nodes.length === 0) return undefined;
  const { box, top, bottom } = sight;
  const bounds = getNodesBounds(nodes);
  const from = flow.flowToScreenPosition(bounds);
  const to = flow.flowToScreenPosition({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
  const seen = from.x >= box.left && to.x <= box.right && from.y >= top && to.y <= bottom;
  return { ...sight, bounds, from, to, seen };
}

/** Shows all of these nodes, if any is out of sight: centred, and no closer than the view already is. */
export function revealAll(flow: ReactFlowInstance, ids: readonly string[]): void {
  const found = sighted(flow, ids);
  if (!found || found.seen) return;
  const { box, top, bottom, bounds } = found;
  const { zoom } = flow.getViewport();
  const view = getViewportForBounds(bounds, box.width, bottom - top, MIN_ZOOM, zoom, "10%");
  void flow.setViewport({ ...view, y: view.y + top - box.top });
}

/**
 * Moves the view only as far as brings both ends of a connection into sight, clear of the panel, and not at all where
 * they are in it. It never zooms in, and zooms out only where the two do not fit.
 */
export function revealBoth(flow: ReactFlowInstance, ids: readonly string[]): void {
  const found = sighted(flow, ids);
  if (!found || found.seen) return;
  const { box, top, bottom, bounds, from, to } = found;
  const view = flow.getViewport();
  const [width, height] = [box.width, bottom - top];
  const zoomed = to.x - from.x > width || to.y - from.y > height;
  const fits = Math.min((width - 2 * MARGIN) / bounds.width, (height - 2 * MARGIN) / bounds.height);
  const zoom = zoomed ? Math.max(MIN_ZOOM, Math.min(view.zoom, fits)) : view.zoom;
  const scale = zoom / view.zoom;
  /**
   * Along one side, how far the view moves. Zoomed out, it is about the middle of what can be seen, and the two are
   * then kept a margin from the edges; otherwise only what is out of sight is brought in.
   */
  function shift(start: number, end: number, min: number, max: number, origin: number, at: number): number {
    const middle = (min + max) / 2;
    const [near, far] = [middle + (start - middle) * scale, middle + (end - middle) * scale];
    const zoomedTo = middle - origin + (at - (middle - origin)) * scale;
    const room = max - min - (far - near);
    // Too far apart for the smallest zoom there is: centred between them.
    if (room < 0) return zoomedTo + middle - (near + far) / 2;
    const margin = Math.min(MARGIN, room / 2);
    const clear = zoomed ? margin : 0;
    if (far > max - clear) return zoomedTo + max - margin - far;
    return near < min + clear ? zoomedTo + min + margin - near : zoomedTo;
  }
  const x = shift(from.x, to.x, box.left, box.right, box.left, view.x);
  const y = shift(from.y, to.y, top, bottom, box.top, view.y);
  void flow.setViewport({ x, y, zoom });
}

/**
 * Moves the view just enough to bring the node out from under the panel, keeping the zoom.
 * @param anywhere Also from out of view on the other sides, for a node that was chosen without being pointed at.
 */
export function reveal(flow: ReactFlowInstance, id: string, anywhere = false): void {
  const node = cardOf(id);
  const sight = inSight();
  if (!node || !sight) return;
  const { box, top, bottom } = sight;
  const { x, y } = node.position;
  const from = flow.flowToScreenPosition({ x, y });
  const to = flow.flowToScreenPosition({ x: x + (node.width ?? 0), y: y + (node.height ?? 0) });
  /** How far to move along one side, never pushing the near edge out in order to bring the far one in. */
  function shift(start: number, end: number, min: number, max: number, near: boolean): number {
    if (end > max - MARGIN) return Math.min(0, Math.max(max - MARGIN - end, min + MARGIN - start));
    if (near && start < min + MARGIN) return min + MARGIN - start;
    return 0;
  }
  const dx = shift(from.x, to.x, box.left, box.right, anywhere);
  const covered = bottom < box.bottom;
  const dy = covered || anywhere ? shift(from.y, to.y, top, bottom, anywhere) : 0;
  if (dx === 0 && dy === 0) return;
  const view = flow.getViewport();
  void flow.setViewport({ x: view.x + dx, y: view.y + dy, zoom: view.zoom });
}

/**
 * Moves the view up, just enough to bring a line out from under the panel where that lies over the canvas, as on a
 * phone. Not the two cards it joins, which are often further apart than a phone is wide.
 */
export function revealLine(flow: ReactFlowInstance, id: string): void {
  // All of the line: what is drawn of it is left out where it passes under cards.
  const line = document.querySelector(`.react-flow__edge[data-id="${id}"] .react-flow__edge-interaction`)?.getBoundingClientRect();
  const sight = inSight();
  if (!line || !sight || sight.bottom >= sight.box.bottom) return;
  // Never pushing its top out of sight to bring its bottom in.
  const dy = Math.min(0, Math.max(sight.bottom - MARGIN - line.bottom, sight.top + MARGIN - line.top));
  if (dy === 0) return;
  const view = flow.getViewport();
  void flow.setViewport({ ...view, y: view.y + dy });
}
