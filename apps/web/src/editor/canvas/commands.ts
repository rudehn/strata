// What can be done on the canvas, from the keyboard, the toolbar or a menu.
import { useToast } from "@rudehn/ui";
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { Conflict } from "@strata/core";
import { useReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import { addNode, connect, deletionOf, moveNodes } from "../actions.ts";
import type { Deletion, Point } from "../actions.ts";
import { linesOf, shown, SNAP } from "./elements.ts";
import { useEditor } from "./ui.ts";

const BLOCKED = "Nothing was undone, because newer changes are in the way.";
const BLOCKED_REDO = "Nothing was redone, because newer changes are in the way.";

export const FIT = { maxZoom: 1, padding: "10%" } as const;

/** How a model is first shown. A phone would have to shrink most models past reading to get all of one in. */
export const openingFit = () => (window.matchMedia?.("(max-width: 40rem)").matches ? { ...FIT, minZoom: 0.6 } : FIT);

export function useCommands() {
  const { store, ui } = useEditor();
  const flow = useReactFlow();
  const toast = useToast();

  return useMemo(() => {
    const canvas = () => document.querySelector<HTMLElement>(".react-flow");

    /** Makes the move in hand part of the model. */
    function settle(): void {
      const { moving } = ui.getState();
      if (moving.size === 0) return;
      moveNodes(store, moving);
      ui.setState({ moving: new Map() });
    }

    /** Adds a node there, snapped and clear of one already at that very place, and starts naming it. */
    function addAt({ x, y }: Point): void {
      settle();
      const snap = (value: number) => Math.round(value / SNAP) * SNAP;
      const at = { x: snap(x - DEFAULT_NODE_SIZE.width / 2), y: snap(y - DEFAULT_NODE_SIZE.height / 2) };
      const nodes = [...store.getState().graph.nodes.values()];
      while (nodes.some((node) => node.x !== null && node.y !== null && Math.abs(node.x - at.x) < 16 && Math.abs(node.y - at.y) < 16)) {
        at.x += SNAP * 3;
        at.y += SNAP * 3;
      }
      const id = addNode(store, at);
      if (!id) return;
      store.getState().select({ nodes: new Set([id]), edges: new Set() });
      ui.setState({ naming: id });
    }

    function rename(id: string): void {
      const node = flow.getInternalNode(id);
      const box = canvas()?.getBoundingClientRect();
      if (!node || !box) return;
      // A node out of sight is not drawn, so bring it into sight to name it.
      const { x, y } = node.internals.positionAbsolute;
      const middle = { x: x + (node.measured.width ?? 0) / 2, y: y + (node.measured.height ?? 0) / 2 };
      const on = flow.flowToScreenPosition(middle);
      if (on.x < box.left || on.x > box.right || on.y < box.top || on.y > box.bottom) {
        void flow.setCenter(middle.x, middle.y, { zoom: flow.getZoom() });
      }
      ui.setState({ naming: id });
    }

    async function reverse(change: () => Promise<Conflict[]>, blocked: string): Promise<void> {
      settle();
      const conflicts = await change();
      if (conflicts.length > 0) toast.show({ title: blocked, variant: "destructive" });
    }

    const undo = () => reverse(store.getState().undo, BLOCKED);

    function remove({ what, operations }: Deletion): void {
      const { edit } = store.getState();
      if (edit(`Delete ${what}`, operations)) return;
      const deleted = store.getState().latest;
      toast.show({
        title: `Deleted ${what}`,
        action: {
          label: "Undo",
          // Undo takes back the last change, which by now may be another one.
          onClick: () => {
            if (store.getState().latest === deleted) void undo();
            else toast.show({ title: `Not brought back: the model has changed since`, description: "Use Undo to step back through the changes." });
          },
        },
      });
    }

    return {
      settle,
      addAt,
      addAtCentre: () => {
        const box = canvas()?.getBoundingClientRect();
        if (box) addAt(flow.screenToFlowPosition({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { snapToGrid: false }));
      },
      rename,
      startConnecting(id: string) {
        settle();
        ui.setState({ connecting: id });
      },
      connect(sourceId: string, targetId: string) {
        settle();
        connect(store, sourceId, targetId);
      },
      /** Deletes the selection, asking first if that would take more than what is selected. */
      deleteSelected: () => {
        settle();
        const { graph, selection } = store.getState();
        const deletion = deletionOf(graph, selection);
        if (!deletion) return;
        if (deletion.question) ui.setState({ asking: deletion });
        else remove(deletion);
      },
      /** Deletes what has been agreed to, as far as it is still there. */
      deleteAgreed() {
        const { graph, selection } = store.getState();
        const deletion = deletionOf(graph, selection);
        if (deletion) remove(deletion);
      },
      selectAll: () => {
        const { graph, selection, select } = store.getState();
        select({
          nodes: new Set(shown(graph).map(({ id }) => id)),
          edges: new Set(linesOf(graph, selection).map(({ id }) => id)),
        });
      },
      undo,
      redo: () => reverse(store.getState().redo, BLOCKED_REDO),
      fit: () => void flow.fitView({ ...FIT, duration: 200 }),
    };
  }, [store, ui, flow, toast]);
}

export type Commands = ReturnType<typeof useCommands>;
