// What can be done on the canvas, from the keyboard, the toolbar or a menu.
import { useToast } from "@rudehn/ui";
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { LayerId } from "@strata/core";
import { useReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { addNode, connect, deletionOf, moveNodes } from "../actions.ts";
import type { Deletion, Point } from "../actions.ts";
import { changeElsewhere } from "../elsewhere.ts";
import { layerOf, layerOfEdge, pathOfLayer, selectionOf, viewOf } from "../layer.ts";
import type { Target } from "../layer.ts";
import { focusAfter, focusDrawn, focusNode, show } from "./focus.ts";
import { freeSpot } from "./freeSpot.ts";
import { SNAP } from "./elements.ts";
import { useEditor } from "./ui.ts";

const BLOCKED = {
  undo: "Nothing was undone, because newer changes are in the way.",
  redo: "Nothing was redone, because newer changes are in the way.",
};

export const FIT = { maxZoom: 1, padding: "10%" } as const;
// Far enough out to see all of a model at the size limit.
export const MIN_ZOOM = 0.02;

export function useCommands() {
  const { store, ui, modelId, layer, memory } = useEditor();
  const navigate = useNavigate();
  const flow = useReactFlow();
  const toast = useToast();

  return useMemo(() => {
    // Not the layer these were made in, for the sake of a message's button pressed after it was left.
    const here = () => memory.standing();
    const canvas = () => document.querySelector<HTMLElement>(".react-flow");

    /** Makes the move in hand part of the model. */
    function settle(): void {
      const { moving, dragging } = ui.getState();
      // A drag is one change, made when it ends.
      if (dragging || moving.size === 0) return;
      moveNodes(store, moving);
      ui.setState({ moving: new Map() });
    }

    const snap = (value: number) => Math.round(value / SNAP) * SNAP;
    const cornerFor = ({ x, y }: Point) => ({
      x: snap(x - DEFAULT_NODE_SIZE.width / 2),
      y: snap(y - DEFAULT_NODE_SIZE.height / 2),
    });

    /** Adds a node with its corner there and starts naming it. */
    function add(corner: Point): string | undefined {
      const id = addNode(store, layer, corner);
      if (!id) return undefined;
      store.getState().select({ nodes: new Set([id]), edges: new Set() });
      ui.setState({ naming: id });
      return id;
    }

    /** Adds a node centred on the point, as near as the grid allows: where someone pointed. */
    function addAt(point: Point): void {
      settle();
      add(cornerFor(point));
    }

    /** Adds a node in the free space nearest the middle of what is in view, and brings it into view. */
    function addAtCentre(): void {
      settle();
      const box = canvas()?.getBoundingClientRect();
      if (!box) return;
      const middle = flow.screenToFlowPosition(
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        { snapToGrid: false },
      );
      const taken = flow.getNodes().map(({ position, width = 0, height = 0 }) => ({
        ...position,
        width,
        height,
      }));
      const corner = freeSpot(cornerFor(middle), DEFAULT_NODE_SIZE, taken);
      if (!add(corner)) return;
      const from = flow.flowToScreenPosition(corner);
      const to = flow.flowToScreenPosition({
        x: corner.x + DEFAULT_NODE_SIZE.width,
        y: corner.y + DEFAULT_NODE_SIZE.height,
      });
      if (from.x < box.left || to.x > box.right || from.y < box.top || to.y > box.bottom) {
        void flow.setCenter(corner.x + DEFAULT_NODE_SIZE.width / 2, corner.y + DEFAULT_NODE_SIZE.height / 2, {
          zoom: flow.getZoom(),
        });
      }
    }

    function rename(id: string): void {
      // In the first instant of a layer its cards are not yet known: the name field comes with the card.
      ui.setState({ naming: id });
      const node = flow.getInternalNode(id);
      const box = canvas()?.getBoundingClientRect();
      if (!node || !box) return;
      // A node out of sight is not drawn, so bring it into sight to name it.
      const { x, y } = node.internals.positionAbsolute;
      const middle = {
        x: x + (node.measured.width ?? 0) / 2,
        y: y + (node.measured.height ?? 0) / 2,
      };
      const on = flow.flowToScreenPosition(middle);
      if (on.x < box.left || on.x > box.right || on.y < box.top || on.y > box.bottom) {
        void flow.setCenter(middle.x, middle.y, { zoom: flow.getZoom() });
      }
    }

    async function reverse(which: "undo" | "redo"): Promise<void> {
      // Mid-drag there is nothing whole to take back yet.
      if (ui.getState().dragging) return;
      settle();
      const { graph: before, undoLabel, redoLabel, [which]: change } = store.getState();
      const answered = change();
      // The change shows at once, unless it is somewhere else.
      const elsewhere = changeElsewhere(before, store.getState().graph, here(), inPanel());
      const said =
        elsewhere &&
        toast.show({
          title: which === "undo" ? `Undone: ${undoLabel}` : `Redone: ${redoLabel}`,
          action: {
            label: "Go there",
            onClick: () => {
              // Left open it would keep the keyboard, which is wanted where this leads.
              said?.close();
              goTo(elsewhere.layer, elsewhere.target);
            },
          },
        });
      if ((await answered).length > 0) {
        said?.close();
        toast.show({ title: BLOCKED[which], variant: "destructive" });
      }
    }

    /** The ids of what the panel is about. */
    function inPanel(): ReadonlySet<string> {
      const { nodes, edges } = store.getState().selection;
      const about = new Set([...nodes, ...edges]);
      const open = here();
      if (about.size === 0 && open !== null && ui.getState().details) about.add(open);
      return about;
    }

    const undo = () => reverse("undo");

    /** Deletes, and says so with a way back. The focus goes to a node near what went. */
    function remove({ what, operations }: Deletion): void {
      const { graph, edit } = store.getState();
      const gone = operations.flatMap((operation) => (operation.op === "removeNode" ? [operation.id] : []));
      const next = focusAfter(graph, gone, flow.getNodes());
      if (edit(`Delete ${what}`, operations)) return;
      focusNode(next);
      const deleted = store.getState().latest;
      const said = toast.show({
        title: `Deleted ${what}`,
        action: {
          label: "Undo",
          onClick: () => {
            void undo();
            focusNode(gone[0] ?? next);
          },
        },
      });
      // Undo takes back the last change: once that is another one, the offer would not be true.
      const stop = store.subscribe(({ latest }) => {
        if (latest === deleted) return;
        stop();
        said.close();
      });
    }

    /** Makes what is in hand part of the model, before the layer it is in is left. */
    function leave(): void {
      settle();
      // Leaving a field saves what was typed in it.
      const field = document.activeElement;
      if (field instanceof HTMLElement && field.matches("input, textarea")) field.blur();
    }

    /** Opens a layer, and selects and reveals the target there. */
    function goTo(to: LayerId, target?: Target): void {
      if (ui.getState().dragging) return;
      leave();
      const layer = here();
      if (to !== layer) {
        memory.ask(to, target);
        void navigate(pathOfLayer(modelId, to));
      } else if (target) {
        store.getState().select(selectionOf(target));
        if (!focusDrawn(store.getState().graph, layer, target)) memory.toFocus(target);
        // Once the panel shows it, which settles how much room there is.
        requestAnimationFrame(() => show(flow, store.getState().graph, layer, target));
      }
    }

    /** Opens a node of this layer. A stand-in opens where its node is, with it selected. */
    function openNode(id: string): void {
      const { graph } = store.getState();
      const at = layerOf(graph, id);
      if (at === here()) goTo(id);
      else goTo(at, { node: id });
    }

    /** Goes into the panel to name a connection, which has no field of its own on the canvas. */
    function nameConnection(id: string): void {
      settle();
      store.getState().select({ nodes: new Set(), edges: new Set([id]) });
      ui.setState({ entering: true });
    }

    /** As nameConnection, for a line on screen, which may stand for several: they are then all selected, to be read. */
    function nameLine(id: string): void {
      const line = viewOf(store.getState().graph, layer).lines.find((line) => line.id === id);
      if (!line) return;
      if (line.edges.length === 1) return nameConnection(line.edges[0]!.id);
      settle();
      store.getState().select({
        nodes: new Set(),
        edges: new Set(line.edges.map((edge) => edge.id)),
      });
      ui.setState({ entering: true });
    }

    /** Selects a line's connections. Pressed again with Enter, goes into the panel for them. */
    function enterLine(id: string, enter: boolean): void {
      const line = viewOf(store.getState().graph, layer).lines.find((line) => line.id === id);
      if (!line) return;
      const { selection, select } = store.getState();
      const ids = line.edges.map((edge) => edge.id);
      if (enter && ids.every((edge) => selection.edges.has(edge))) return nameLine(id);
      select({ nodes: new Set(), edges: new Set(ids) });
    }

    return {
      leave,
      goTo,
      openNode,
      /** Selects a node, in the layer it is in. */
      showNode: (id: string) => goTo(layerOf(store.getState().graph, id), { node: id }),
      showEdge: (id: string) => goTo(layerOfEdge(store.getState().graph, id, here()), { edge: id }),
      /** Opens the layer above this one. */
      up: () => {
        const layer = here();
        if (layer !== null) goTo(layerOf(store.getState().graph, layer));
      },
      enterLine,
      nameLine,
      nameConnection,
      /**
       * What a double click or double tap does: opens a node, or names a connection.
       * @returns whether it was on either.
       */
      openTarget: (target: Element): boolean => {
        const node = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
        const edge =
          target.closest<HTMLElement>(".react-flow__edge")?.dataset.id ??
          target.closest<HTMLElement>("[data-edge]")?.dataset.edge;
        if (node) openNode(node);
        else if (edge) nameLine(edge);
        return Boolean(node || edge);
      },
      settle,
      addAt,
      addAtCentre,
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
        if (ui.getState().dragging) return;
        settle();
        const { graph, selection, refresh } = store.getState();
        const deletion = deletionOf(graph, selection, viewOf(graph, layer).lines);
        if (!deletion) return;
        if (!deletion.question) return remove(deletion);
        ui.setState({ asking: true });
        // Others may have changed the model since it was last read, and the question is to be true.
        void refresh();
      },
      remove,
      selectAll: () => {
        const { graph, select } = store.getState();
        const view = viewOf(graph, layer);
        select({
          nodes: new Set(view.nodes.map(({ id }) => id)),
          edges: new Set(view.lines.flatMap(({ edges }) => edges.map(({ id }) => id))),
        });
      },
      /** Goes into the panel, which with nothing selected shows the model. */
      editDetails() {
        settle();
        const { nodes, edges } = store.getState().selection;
        ui.setState({
          entering: true,
          ...(nodes.size + edges.size === 0 && { details: true }),
        });
      },
      undo,
      redo: () => reverse("redo"),
      fit: () => void flow.fitView({ ...FIT, duration: 200 }),
    };
  }, [store, ui, modelId, layer, memory, navigate, flow, toast]);
}

export type Commands = ReturnType<typeof useCommands>;
