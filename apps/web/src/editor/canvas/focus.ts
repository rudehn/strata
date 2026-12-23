// Where the keyboard is left when what had it goes away.
import type { Graph, LayerId } from "@strata/core";
import type { Node, ReactFlowInstance } from "@xyflow/react";
import { useLayoutEffect } from "react";
import type { RefObject } from "react";
import { viewOf } from "../layer.ts";
import type { Target } from "../layer.ts";
import { reveal } from "../panel/usePanelPlacement.ts";

const element = (id: string | undefined) =>
  id === undefined ? null : document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);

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
        if (it.isConnected || document.activeElement !== document.body) return;
        document.querySelector<HTMLElement>("[data-key-sink]")?.focus({ preventScroll: true });
      });
    };
  }, [ref]);
}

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

/** Once it has been drawn, and whatever was closing has given the focus back. */
export function focusNode(id: string | undefined): void {
  requestAnimationFrame(() => requestAnimationFrame(() => focusTarget(id)?.focus({ preventScroll: true })));
}

/** Brings the target into view and gives it the keyboard, or the canvas when there is none. */
export function show(flow: ReactFlowInstance, graph: Graph, layer: LayerId, target: Target | null): void {
  if (!target) {
    // Only when the keyboard was left nowhere: it may be where what is being typed goes nowhere.
    if (document.activeElement !== document.body) return;
    return document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
  }
  if ("node" in target) {
    reveal(flow, target.node, true);
    return focusNode(target.node);
  }
  const line = viewOf(graph, layer).lines.find(({ edges }) => edges.some(({ id }) => id === target.edge));
  if (!line) return;
  // Both ends, as far as they fit, the one it leads to having the last word.
  reveal(flow, line.sourceId, true);
  reveal(flow, line.targetId, true);
  document.querySelector<HTMLElement>(`.react-flow__edge[data-id="${line.id}"]`)?.focus({ preventScroll: true });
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
  // A stand-in is not somewhere to be left.
  const left = drawn.filter(({ id, type }) => !going.has(id) && type !== "standIn");
  const near = left.filter(({ id }) => connected.has(id));
  const distance = ({ position }: Node) => Math.hypot(position.x - from.x, position.y - from.y);
  return (near.length > 0 ? near : left).toSorted((a, b) => distance(a) - distance(b))[0]?.id;
}
