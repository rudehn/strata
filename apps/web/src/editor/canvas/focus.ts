// Where the keyboard is left when what had it goes away.
import type { Graph } from "@strata/core";
import type { Node } from "@xyflow/react";

const element = (id: string | undefined) =>
  id === undefined ? null : document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);

/** The node's element, or else the canvas. */
export const focusTarget = (id: string | undefined) =>
  element(id) ?? document.querySelector<HTMLElement>("[data-canvas]");

/** Puts the keyboard on the first thing in the panel, once it is there. */
export function focusPanel(): void {
  const first = '[data-slot="side-panel-body"] :is(textarea, input, button, a)';
  requestAnimationFrame(() =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(first)?.focus({ preventScroll: true })),
  );
}

/** Once it has been drawn, and whatever was closing has given the focus back. */
export function focusNode(id: string | undefined): void {
  requestAnimationFrame(() => requestAnimationFrame(() => focusTarget(id)?.focus({ preventScroll: true })));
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
  const left = drawn.filter(({ id }) => !going.has(id));
  const near = left.filter(({ id }) => connected.has(id));
  const distance = ({ position }: Node) => Math.hypot(position.x - from.x, position.y - from.y);
  return (near.length > 0 ? near : left).toSorted((a, b) => distance(a) - distance(b))[0]?.id;
}
