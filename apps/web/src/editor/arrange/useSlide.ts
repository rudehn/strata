// Has the cards and outside cards of the canvas slide to where a preview puts them, or takes them back from.
import type { Point } from "@strata/core";
import type { Places } from "@strata/layout";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

/** As long as the transition in arrange.css. */
const SLIDE = 250;

const moved = (before: ReadonlyMap<string, Point>, now: ReadonlyMap<string, Point>) =>
  [...now].some(([id, { x, y }]) => {
    const was = before.get(id);
    return was !== undefined && (was.x !== x || was.y !== y);
  });

/**
 * Marks the element `data-sliding` while cards are on their way. Only then, so that nothing else that moves a card, a drag
 * above all, is slowed by it.
 * @param inHand Whether cards are being moved by hand, which ends the slide at once.
 * @param preview The places of the preview: cards slide only as these come, change or go.
 * @param drawn Where each card is drawn.
 */
export function useSlide(
  element: RefObject<HTMLElement | null>,
  preview: Places | undefined,
  drawn: ReadonlyMap<string, Point>,
  inHand: boolean,
): void {
  const last = useRef({ preview, drawn });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Before React Flow moves the cards, which it does a step after this.
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { preview, drawn };
    // A kept arrangement is where its preview was, and its lines are not to blink.
    if (before.preview === preview || !moved(before.drawn, drawn)) return;
    element.current?.setAttribute("data-sliding", "");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => element.current?.removeAttribute("data-sliding"), SLIDE);
  }, [element, preview, drawn]);
  useLayoutEffect(() => {
    if (!inHand) return;
    clearTimeout(timer.current);
    element.current?.removeAttribute("data-sliding");
  }, [element, inHand]);
  useEffect(() => () => clearTimeout(timer.current), []);
}
