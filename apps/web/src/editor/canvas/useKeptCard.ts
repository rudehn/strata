// Keeps the keyboard near a card or line of it that a change folds away behind a "more" card, or brings back out.
import { isMore } from "@strata/core";
import type { LayerView } from "@strata/core";
import { useLayoutEffect, useRef } from "react";
import { focusNode } from "./focus.ts";

/** Where the keyboard goes for what has it and is in `before` but no longer drawn in `now`; null to leave it be. */
function insteadOf(id: string, before: LayerView, now: LayerView): { to: string | undefined } | null {
  if (isMore(id)) {
    if (now.more.some((card) => card.id === id)) return null;
    // Back to the first of those it stood for that is now shown.
    const shown = new Set(now.standIns.map((node) => node.id));
    return { to: before.more.find((card) => card.id === id)?.nodes.find((node) => shown.has(node.id))?.id };
  }
  const card = now.more.find(({ nodes }) => nodes.some((node) => node.id === id));
  if (card) return { to: card.id };
  const line = before.lines.find((each) => each.id === id);
  if (!line || now.lines.some((each) => each.id === id)) return null;
  const first = line.edges[0]!.id;
  const into = now.lines.find(({ edges }) => edges.some((edge) => edge.id === first));
  const end = [into?.sourceId, into?.targetId].find((each) => each !== undefined && isMore(each));
  return end === undefined ? null : { to: end };
}

/** @returns what to tell of everything on the canvas that takes the keyboard. */
export function useKeptCard(view: LayerView): (focused: Element) => void {
  const held = useRef<Element>(null);
  const last = useRef(view);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = view;
    const element = held.current;
    // Still there to be asked: React Flow takes a card away in a later drawing than the one that changes the view.
    if (before === view || !element || element !== document.activeElement) return;
    const id = element.getAttribute("data-id");
    const instead = id === null ? null : insteadOf(id, before, view);
    if (instead) focusNode(instead.to);
  }, [view]);
  return (focused) => (held.current = focused);
}
