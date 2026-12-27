// What can be done on the canvas, from the keyboard, the toolbar or a menu.
import { isPhone } from "../../lib/phone.ts";
import { useToast } from "@rudehn/ui";
import { DEFAULT_NODE_SIZE, freeSpot, isMore, layerView, snap } from "@strata/core";
import type { LayerId, MoreId, Point, Rect } from "@strata/core";
import { useReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import { addNode, arrangeNodes, connect, deletionOf, duplicate, layerName, moveInto, moveNodes, nameOf, swapEnds } from "../actions.ts";
import type { Deletion } from "../actions.ts";
import { cannotArrange, canKeep, inputOf, keptViewport } from "../arrange/preview.ts";
import type { LayoutKind } from "@strata/layout";
import { chatSettings } from "../chatSettings.ts";
import { changeElsewhere } from "../elsewhere.ts";
import { graphFor, layerOf, layerOfEdge, pathOfLayer, sameSelection, selectionOf, viewOf, whereIs } from "../layer.ts";
import type { Target } from "../layer.ts";
import type { Selection } from "../store.ts";
import { useRefuse } from "../notices.ts";
import { proposals, proposedOf } from "../proposals.ts";
import { byKeyboard, isPressed } from "../press.ts";
import { coveredTop, fitAll, viewMoveTime } from "../panel/usePanelPlacement.ts";
import { cardOf, everyCard } from "./everyCard.ts";
import { focusAfter, focusDrawn, focusNode, revealEnds, show } from "./focus.ts";
import { onLines } from "./onLines.ts";
import { routerOf } from "./routers.ts";
import { useEditor } from "./ui.ts";
import { isCoarse } from "./useCoarsePointer.ts";

const BLOCKED = {
  undo: "Nothing was undone, because newer changes are in the way.",
  redo: "Nothing was redone, because newer changes are in the way.",
};

// The last thing said of a change taken back or made again. A phone shows one at a time, as two cover most of what is
// left of the canvas above its sheet.
let reversal: { close: () => void } | undefined;
// The last message about a key pressed on a node outside: one at a time, from whatever layer.
let outside: { close: () => void } | undefined;

export function useCommands() {
  const { store, ui, modelId, layer, memory, hidden } = useEditor();
  const navigate = useNavigate();
  const flow = useReactFlow();
  const toast = useToast();
  const refused = useRefuse();

  return useMemo(() => {
    // Not the layer these were made in, for the sake of a message's button pressed after it was left.
    const here = () => memory.standing();
    const canvas = () => document.querySelector<HTMLElement>(".react-flow");
    const unseen = () => hidden.getState().types;
    const viewAt = (at: LayerId) => viewOf(store.getState().graph, at, unseen());
    /** Whether an arrangement is being previewed, during which nothing is edited, selected, opened or listed. */
    const previewing = () => ui.getState().arranging !== null;
    const reveal = (at: LayerId, target: Target) => show(flow, store.getState().graph, at, unseen(), target);
    /** The model with what is proposed, where there are layers that the model does not have yet. */
    const asProposed = () => proposedOf(store.getState().graph, proposals.getState()[modelId.toLowerCase()]);
    /** Whether the layer on screen is one that there is only in the proposal, which nothing can be edited in. */
    const onlyProposed = () => {
      const layer = here();
      return layer !== null && !store.getState().graph.nodes.has(layer);
    };

    /** Makes the move in hand part of the model. */
    function settle(): void {
      const { moving, drag } = ui.getState();
      // A drag is one change, made when it ends.
      if (drag || moving.size === 0) return;
      moveNodes(store, moving);
      ui.setState({ moving: new Map() });
    }

    /** Whether a card there would be on a line of this layer. */
    function crossed(): (card: Rect) => boolean {
      const boxes = new Map(
        everyCard().map(({ id, position, width = 0, height = 0 }) => [id, { ...position, width, height }]),
      );
      return onLines(viewAt(here()).lines, boxes, routerOf(memory, here()).routes);
    }

    const cornerFor = ({ x, y }: Point) => ({
      x: snap(x - DEFAULT_NODE_SIZE.width / 2),
      y: snap(y - DEFAULT_NODE_SIZE.height / 2),
    });

    /** Adds a node with its corner there and starts naming it. */
    function add(corner: Point): string | undefined {
      if (onlyProposed()) return undefined;
      const id = addNode(store, layer, corner);
      if (!id) return undefined;
      store.getState().select({ nodes: new Set([id]), edges: new Set() });
      ui.setState({ naming: id });
      return id;
    }

    /** Adds a node centred on the point, as near as the grid allows: where someone pointed. */
    function addAt(point: Point): void {
      if (previewing()) return;
      settle();
      add(cornerFor(point));
    }

    /** Adds a node in the free space nearest the middle of what is in view, and brings it into view. */
    function addAtCentre(): void {
      if (previewing()) return;
      settle();
      const box = canvas()?.getBoundingClientRect();
      if (!box) return;
      const middle = flow.screenToFlowPosition(
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        { snapToGrid: false },
      );
      const taken = everyCard().map(({ position, width = 0, height = 0 }) => ({ ...position, width, height }));
      const corner = freeSpot(cornerFor(middle), DEFAULT_NODE_SIZE, taken, crossed());
      if (!add(corner)) return;
      const from = flow.flowToScreenPosition(corner);
      const to = flow.flowToScreenPosition({
        x: corner.x + DEFAULT_NODE_SIZE.width,
        y: corner.y + DEFAULT_NODE_SIZE.height,
      });
      if (from.x < box.left || to.x > box.right || from.y < box.top + coveredTop() || to.y > box.bottom) {
        void flow.setCenter(corner.x + DEFAULT_NODE_SIZE.width / 2, corner.y + DEFAULT_NODE_SIZE.height / 2, {
          zoom: flow.getZoom(),
        });
      }
    }

    function search(): void {
      if (ui.getState().drag) return;
      settle();
      // Noted now: the dialog takes the keyboard, and a name being typed on the canvas goes with it.
      ui.setState({ searching: { from: document.activeElement } });
    }

    function rename(id: string): void {
      if (previewing()) return;
      // In the first instant of a layer its cards are not yet known: the name field comes with the card.
      ui.setState({ naming: id });
      const node = cardOf(id);
      const box = canvas()?.getBoundingClientRect();
      if (!node || !box) return;
      // A node out of sight is not drawn, so bring it into sight to name it.
      const { x, y } = node.position;
      const middle = { x: x + (node.width ?? 0) / 2, y: y + (node.height ?? 0) / 2 };
      const on = flow.flowToScreenPosition(middle);
      if (on.x < box.left || on.x > box.right || on.y < box.top + coveredTop() || on.y > box.bottom) {
        void flow.setCenter(middle.x, middle.y, { zoom: flow.getZoom() });
      }
    }

    async function reverse(which: "undo" | "redo"): Promise<void> {
      // Mid-drag there is nothing whole to take back yet.
      if (ui.getState().drag || previewing()) return;
      settle();
      const { graph: before, undoLabel, redoLabel, [which]: change } = store.getState();
      const answered = change();
      // The change shows at once, unless it is somewhere else.
      const elsewhere = changeElsewhere(before, store.getState().graph, here(), inPanel(), unseen());
      // Taking away what was hidden shows nothing here, and leaves nowhere to go.
      const nowhere = elsewhere && !elsewhere.target && elsewhere.layer === here();
      if (elsewhere && isPhone()) reversal?.close();
      const said =
        elsewhere &&
        toast.show({
          title: which === "undo" ? `Undone: ${undoLabel}` : `Redone: ${redoLabel}`,
          action: nowhere
            ? undefined
            : {
                label: "Go there",
                onClick: () => {
                  // Left open it would keep the keyboard, which is wanted where this leads.
                  said?.close();
                  goThere(elsewhere.layer, elsewhere.target);
                },
              },
        });
      if (said) reversal = said;
      const conflicts = await answered;
      // Not done after all, and why has been said.
      if (conflicts === null) said?.close();
      else if (conflicts.length > 0) {
        said?.close();
        refused(BLOCKED[which]);
      }
    }

    /** The ids of what the panel is about. */
    function inPanel(): ReadonlySet<string> {
      const { nodes, edges } = store.getState().selection;
      const about = new Set([...nodes, ...edges]);
      const { looking } = ui.getState();
      if (about.size === 0 && looking !== null) about.add(looking);
      const open = here();
      if (about.size === 0 && open !== null && ui.getState().details) about.add(open);
      return about;
    }

    const undo = () => reverse("undo");

    /** Deletes, and says so with a way back. The focus goes to a node near what went. */
    function remove({ what, operations }: Deletion): void {
      if (previewing()) return;
      const { graph, edit } = store.getState();
      const gone = operations.flatMap((operation) => (operation.op === "removeNode" ? [operation.id] : []));
      const next = focusAfter(graph, gone, everyCard());
      const error = edit(`Delete ${what}`, operations);
      if (error) return refused(error.message);
      focusNode(next);
      const deleted = store.getState().latest;
      const said = toast.show({
        title: `Deleted ${what}`,
        action: {
          label: "Undo",
          onClick: () => {
            giveWay();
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

    /**
     * Before going to another place in the layer on screen, makes a step of it in the browser's history, under the same
     * address. None for where one already is.
     * @param another Another place although the same is selected: another connection of a line.
     */
    function step(to: Selection, another = false): void {
      const { listing, looking } = ui.getState();
      if (!another && listing === null && looking === null && sameSelection(store.getState().selection, to)) return;
      // At once, so that the step being left is kept as it is, before anything of the next is selected.
      flushSync(() => void navigate(pathOfLayer(modelId, here())));
    }

    /** Opens a layer, and selects and reveals the target there. */
    function goTo(to: LayerId, target?: Target): void {
      if (ui.getState().drag) return;
      giveWay();
      leave();
      const layer = here();
      // What was chosen is to be seen, hidden or not.
      const chosen = target && "edge" in target ? store.getState().graph.edges.get(target.edge) : undefined;
      if (chosen) hidden.getState().show(chosen.type);
      if (to !== layer) {
        memory.ask(to, target);
        void navigate(pathOfLayer(modelId, to));
      } else if (target) {
        step(selectionOf(target));
        store.getState().select(selectionOf(target));
        const focused = focusDrawn(store.getState().graph, layer, unseen(), target);
        if (!focused) memory.toFocus(target);
        // Once the panel shows it, which settles how much room there is.
        requestAnimationFrame(() => reveal(layer, target));
      }
    }

    /** As goTo, for a message's button, whose target may have been deleted since. */
    function goThere(to: LayerId, target?: Target): void {
      giveWay();
      const { graph } = store.getState();
      const there = (of: Target) => ("node" in of ? graph.nodes.has(of.node) : "edge" in of && graph.edges.has(of.edge));
      if (target && !there(target)) return gone();
      goTo(to, target);
    }

    const gone = () => void toast.show({ title: "It is no longer there." });

    /**
     * Says what has been done out of view, and offers to go there, until something else is done.
     * @param find Where that is by then, or undefined if it has gone.
     */
    function offer(title: string, find: () => [LayerId, Target] | undefined, description?: string): void {
      const done = store.getState().latest;
      const said = toast.show({
        title,
        description,
        action: {
          label: "Go there",
          onClick: () => {
            said.close();
            giveWay();
            const there = find();
            if (there) goThere(...there);
            else gone();
          },
        },
      });
      const stop = store.subscribe(({ latest }) => {
        if (latest === done) return;
        stop();
        said.close();
      });
    }

    /** The selected nodes that are in this layer. */
    function picked(): string[] {
      const { graph, selection } = store.getState();
      return [...selection.nodes].filter((id) => graph.nodes.get(id)?.parentId === here());
    }

    /**
     * Puts nodes of this layer into another node, or at the top.
     * @returns the node the keyboard goes to instead, if any is left.
     */
    function moveTo(ids: readonly string[], to: LayerId): string | undefined {
      if (ui.getState().drag || previewing()) return undefined;
      leave();
      const { graph, latest } = store.getState();
      const next = focusAfter(graph, ids, everyCard());
      moveInto(store, ids, to, { places: memory.places, refused });
      if (store.getState().latest === latest) return undefined;
      // At once, so that no key pressed meanwhile is about what can no longer be seen.
      store.getState().select({ nodes: new Set(), edges: new Set() });
      focusNode(next);
      const what = ids.length === 1 ? nameOf(graph.nodes.get(ids[0]!)) : `${ids.length} nodes`;
      const where = to === null ? "to the top of the model" : `into ${nameOf(graph.nodes.get(to))}`;
      offer(`Moved ${what} ${where}`, () => {
        const { graph } = store.getState();
        const [first, ...others] = ids.filter((id) => graph.nodes.has(id));
        if (first === undefined) return undefined;
        const at = layerOf(graph, first);
        return [at, { node: first, with: others.filter((id) => layerOf(graph, id) === at) }];
      });
      return next;
    }

    function duplicateSelected(): void {
      if (ui.getState().drag || previewing()) return;
      leave();
      const [first, ...others] = duplicate(store, picked(), { places: memory.places, refused, crossed: crossed() }) ?? [];
      if (first === undefined) return;
      const target = { node: first, with: others };
      // The keyboard goes to a copy in the drawing that first shows it, and until then to the canvas.
      document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
      memory.toFocus(target);
      // Once the copies are drawn, and the panel, which settles how much room there is.
      requestAnimationFrame(() => requestAnimationFrame(() => reveal(here(), target)));
      // Again then, as a menu closing puts the keyboard back where it was.
      focusNode(first);
    }

    /** Has the panel list what a "more" card stands for, or what the layer does not draw. */
    function list(what: MoreId | "own"): void {
      if (ui.getState().drag || previewing()) return;
      leave();
      store.getState().select({ nodes: new Set(), edges: new Set() });
      ui.setState({ listing: what, looking: null, details: false, tab: "details" });
    }

    /** Has the panel show a node outside the layer, which cannot be selected. */
    function look(id: string): void {
      if (ui.getState().drag) return;
      giveWay();
      leave();
      store.getState().select({ nodes: new Set(), edges: new Set() });
      ui.setState({ looking: id, listing: null, details: false });
    }

    /** Goes to the layer that holds a node, with it selected. */
    function showWhere(id: string): void {
      giveWay();
      const { graph } = store.getState();
      if (!graph.nodes.has(id)) return gone();
      goTo(layerOf(graph, id), { node: id });
    }

    /** Says why a key did nothing to a node that is outside the layer, and offers to go where it can be done. */
    function sayOutside(id: string): void {
      const node = store.getState().graph.nodes.get(id);
      if (!node) return;
      outside?.close();
      const said = toast.show({
        title: `${nameOf(node)} is outside this layer`,
        action: {
          label: "Show where it is",
          onClick: () => {
            said.close();
            showWhere(id);
          },
        },
      });
      outside = said;
    }

    /** Goes to a node or a connection that only the proposal has, and brings it into view. */
    function goToProposed(kind: "node" | "connection", id: string): void {
      const proposed = asProposed();
      if (kind === "node") {
        const node = proposed.nodes.get(id);
        return node ? goTo(node.parentId, { proposed: [id] }) : gone();
      }
      const edge = proposed.edges.get(id);
      if (!edge) return gone();
      const at = layerOfEdge(proposed, id, here(), unseen());
      // Drawn also where its type is hidden.
      const types = new Set(unseen());
      types.delete(edge.type);
      const line = layerView(proposed, at, types).lines.find(({ edges }) => edges.some((edge) => edge.id === id));
      goTo(at, { proposed: line ? [line.sourceId, line.targetId] : [] });
    }

    /** Goes to where a connection is drawn on its own, if it is anywhere, and selects it there. */
    function goToEdge(id: string): void {
      goTo(layerOfEdge(store.getState().graph, id, here(), unseen()), { edge: id });
    }

    /**
     * Shows a connection: where it is drawn on its own, or here, if it is one of those behind a "more" card. There its
     * line is selected, and it is marked among what the panel lists; from that list it is gone on to where it is alone.
     */
    function showEdge(id: string): void {
      giveWay();
      const { graph, select } = store.getState();
      const type = graph.edges.get(id)?.type;
      if (type !== undefined) hidden.getState().show(type);
      const line = viewAt(here()).lines.find(({ edges }) => edges.some((edge) => edge.id === id));
      const folded = line !== undefined && line.edges.length > 1 && (isMore(line.sourceId) || isMore(line.targetId));
      if (!folded) return goToEdge(id);
      if (ui.getState().drag) return;
      leave();
      const among = new Set(line.edges.map((edge) => edge.id));
      // The same place only if that one is still marked in what is selected.
      const { sought } = ui.getState();
      step({ nodes: new Set(), edges: among }, !(sought?.among === store.getState().selection.edges && sought.edge === id));
      select({ nodes: new Set(), edges: among });
      const focus = byKeyboard();
      ui.setState({ sought: { edge: id, among, focus } });
      // The keyboard goes to the row, or else stays with the line.
      if (!focus) focusDrawn(store.getState().graph, here(), unseen(), { edge: id });
      // Once the panel shows it, which settles how much room there is.
      requestAnimationFrame(() => revealEnds(flow, line));
    }

    /** Selects a connection that has just been made here, for its name and type to be given. */
    function selectMade(id: string): void {
      const line = viewAt(here()).lines.find(({ edges }) => edges.some((edge) => edge.id === id))!;
      // Behind a "more" card, among others: its line there is selected, and it is marked in what the panel lists.
      if (line.edges.length > 1 && (isMore(line.sourceId) || isMore(line.targetId))) return showEdge(id);
      leave();
      store.getState().select({ nodes: new Set(), edges: new Set([id]) });
      // A finger has not asked for the keyboard, which would lie over half of what was just drawn.
      // With the chat showing it stays so, and there is no field of the connection's to go to.
      ui.setState({ made: id, listing: null, details: false, entering: !isCoarse() && ui.getState().tab !== "chat" });
    }

    /**
     * Shows the chat and puts the keyboard in its field.
     * @returns whether there is a chat to show.
     */
    function ask(): boolean {
      // On a phone there is nowhere to show the chat during a preview, where the panel is put away.
      if (!chatSettings.getState().chat || ui.getState().drag || (previewing() && isPhone())) return false;
      settle();
      // Until the field is there, what is typed is meant for it, and means nothing to the canvas.
      document.querySelector<HTMLElement>("[data-key-sink]")?.focus({ preventScroll: true });
      ui.setState({ tab: "chat", chatFocus: true });
      return true;
    }

    /** Opens a node's own inside, wherever the node is. */
    function openNode(id: string): void {
      // What stands for several cannot be opened.
      if (isMore(id)) return list(id);
      goTo(id);
    }

    /** Goes into the panel to name a connection, which has no field of its own on the canvas. */
    function nameConnection(id: string): void {
      if (previewing()) return;
      settle();
      store.getState().select({ nodes: new Set(), edges: new Set([id]) });
      ui.setState({ entering: true, tab: "details" });
    }

    /** As nameConnection, for a line on screen, which may stand for several: they are then all selected, to be read. */
    function nameLine(id: string): void {
      if (previewing()) return;
      const line = viewAt(layer).lines.find((line) => line.id === id);
      if (!line) return;
      if (line.edges.length === 1) return nameConnection(line.edges[0]!.id);
      settle();
      store.getState().select({ nodes: new Set(), edges: new Set(line.edges.map((edge) => edge.id)) });
      ui.setState({ entering: true, tab: "details" });
    }

    /** Selects a line's connections. Pressed again with Enter, goes into the panel for them. */
    function enterLine(id: string, enter: boolean): void {
      if (previewing()) return;
      const line = viewAt(layer).lines.find((line) => line.id === id);
      if (!line) return;
      const { selection, select } = store.getState();
      const ids = line.edges.map((edge) => edge.id);
      if (enter && ids.every((edge) => selection.edges.has(edge))) return nameLine(id);
      select({ nodes: new Set(), edges: new Set(ids) });
    }

    /** Puts the keyboard back where it was when the preview started, if that is still there. */
    function restoreFocus(from: Element | null): void {
      if (!(from instanceof HTMLElement || from instanceof SVGElement) || from === document.body) return;
      const to = from.isConnected ? from : document.querySelector<HTMLElement>("[data-canvas]");
      to?.focus({ preventScroll: true });
    }

    /**
     * Ends the preview, with the cards and the view put back as they were. Does nothing with no preview.
     * @param atOnce For what is to follow to find the view where it was, and not on its way there.
     * @param restore Whether the keyboard goes back to where it was when the preview started.
     */
    function endPreview({ atOnce = false, restore = true } = {}): void {
      const { arranging } = ui.getState();
      if (!arranging) return;
      // Drawn at once, so that what the keyboard goes back to takes it, as a field under a panel that takes none would not.
      flushSync(() => ui.setState({ arranging: null }));
      if (restore) restoreFocus(arranging.before.focus);
      // After the focus, which may bring its card into view. A copy, so that each return is told from the one before.
      const returning = { ...arranging.before.viewport };
      ui.setState({ returning });
      // Done also when something else moves the view first: the person, or another move of ours.
      void flow.setViewport(returning, { duration: atOnce ? 0 : viewMoveTime() }).then(() => {
        if (ui.getState().returning === returning) ui.setState({ returning: null });
      });
    }

    const cancelArranging = () => endPreview();

    /** Ends the preview for something else that was asked for, which is then done. */
    const giveWay = () => endPreview({ atOnce: true });

    /** Ends a preview that can go on no longer, and says why. */
    function closeArranging(why: string): void {
      if (!previewing()) return;
      // The keyboard may be busy with what brought this about, as in the chat's field, and then stays there.
      const at = document.activeElement;
      const before = ui.getState().arranging!.before.focus;
      endPreview({ restore: at === document.body || at?.closest("[data-arrange-bar]") != null });
      // A dialog over the canvas would give the keyboard back to what the preview took with it.
      if (at?.closest('[data-slot="dialog-popup"]')) ui.setState({ outlived: before });
      toast.show({ title: why });
    }

    /** Starts previewing an arrangement of this layer, or cancels the preview there is. */
    function arrange(): void {
      if (previewing()) return cancelArranging();
      const { drag } = ui.getState();
      const proposal = proposals.getState()[modelId.toLowerCase()] ?? null;
      // What the pointer has hold of, as a box or a connection, would go on being drawn over the preview.
      if (drag || isPressed() || cannotArrange(store.getState().graph, here(), proposal) !== null) return;
      // Not where the view is, which may still be on its way back from the last preview.
      const before = { viewport: keptViewport(ui.getState(), flow), focus: document.activeElement };
      // What is being typed is saved first, as a change of its own.
      leave();
      ui.setState({ arranging: { kind: "suggested", asked: 0, replaced: 0, shown: null, failed: false, before } });
    }

    /** Has this layout shown. Choosing the one that failed tries it again. */
    function pickLayout(kind: LayoutKind): void {
      const { arranging } = ui.getState();
      if (!arranging || (arranging.kind === kind && !arranging.failed)) return;
      ui.setState({ arranging: { ...arranging, kind, asked: arranging.asked + 1, failed: false } });
    }

    /** Saves the arrangement that is shown, if it is the one chosen and of the layer as it is now. */
    function keepArrangement(): void {
      const { arranging } = ui.getState();
      if (!arranging?.shown || !canKeep(arranging, inputOf(viewAt(here()), memory.places))) return;
      const { graph } = store.getState();
      const kept = arrangeNodes(store, here(), arranging.shown.places);
      if (typeof kept === "object") return refused(kept.refused);
      flushSync(() => ui.setState({ arranging: null }));
      restoreFocus(arranging.before.focus);
      const name = layerName(graph, here());
      toast.show({ title: kept === "arranged" ? `Arranged ${name}` : "Already arranged this way" });
    }

    return {
      arrange,
      pickLayout,
      keepArrangement,
      cancelArranging,
      closeArranging,
      leave,
      goTo,
      openNode,
      showWhere,
      look,
      sayOutside,
      showEdge,
      /** Goes to a node or a connection that a link names. */
      goToThing: (kind: "node" | "connection", id: string) => {
        const { graph } = store.getState();
        if (!(kind === "node" ? graph.nodes : graph.edges).has(id)) return goToProposed(kind, id);
        if (kind === "connection") showEdge(id);
        else goTo(layerOf(store.getState().graph, id), { node: id });
      },
      ask,
      goToEdge,
      list,
      /** Opens the layer above this one. */
      up: () => {
        const layer = here();
        if (layer !== null) goTo(layerOf(graphFor(store.getState().graph, asProposed(), layer), layer));
      },
      /** Opens a node that is proposed, or a copy of one, to look at what would be in it. */
      openProposed: (id: string) => goTo(id),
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
      search,
      addAt,
      addAtCentre,
      rename,
      startConnecting(id: string) {
        // A message may offer this during a preview.
        giveWay();
        settle();
        ui.setState({ connecting: id });
      },
      connect(sourceId: string, targetId: string) {
        if (previewing()) return;
        settle();
        const id = connect(store, sourceId, targetId);
        if (id === undefined) return;
        // What has just been made is to be seen. It has no type, and connections of no type may be hidden.
        hidden.getState().show(store.getState().graph.edges.get(id)!.type);
        if (viewAt(here()).lines.some(({ edges }) => edges.some((edge) => edge.id === id))) return selectMade(id);
        const { graph } = store.getState();
        const [source, target] = [graph.nodes.get(sourceId)!, graph.nodes.get(targetId)!];
        offer(
          `Connected ${nameOf(source)} to ${nameOf(target)}`,
          () => {
            const { graph } = store.getState();
            return graph.edges.has(id) ? [layerOfEdge(graph, id, here(), unseen()), { edge: id }] : undefined;
          },
          `It is not drawn here: ${nameOf(target)} is ${whereIs(graph, target)}.`,
        );
      },
      moveTo,
      /** Asks what the selected nodes are to be moved into. */
      startMoving: () => {
        if (previewing()) return;
        settle();
        const ids = picked();
        if (ids.length > 0) ui.setState({ movingInto: ids });
      },
      /** Puts the selected nodes one layer up. */
      moveOut: () => {
        const layer = here();
        const ids = picked();
        if (layer !== null && ids.length > 0) moveTo(ids, layerOf(store.getState().graph, layer));
      },
      duplicate: duplicateSelected,
      swapEnds(id: string) {
        if (previewing()) return;
        settle();
        const error = swapEnds(store, id);
        if (error) refused(error);
      },
      /** Deletes the selection, asking first if that would take more than what is selected. */
      deleteSelected: () => {
        if (ui.getState().drag || previewing()) return;
        settle();
        const { graph, selection, refresh } = store.getState();
        const deletion = deletionOf(graph, selection, viewAt(layer).lines, unseen());
        if (!deletion) return;
        if (!deletion.question) return remove(deletion);
        ui.setState({ asking: true });
        // Others may have changed the model since it was last read, and the question is to be true.
        void refresh();
      },
      remove,
      selectAll: () => {
        if (previewing()) return;
        // A stand-in is no part of the selection, so keys would mean nothing while it kept the keyboard.
        canvas()?.closest<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
        const { select } = store.getState();
        const view = viewAt(layer);
        select({
          nodes: new Set(view.nodes.map(({ id }) => id)),
          edges: new Set(view.lines.flatMap(({ edges }) => edges.map(({ id }) => id))),
        });
      },
      /** Goes into the panel, which with nothing selected shows the model. */
      editDetails() {
        if (previewing() || (onlyProposed() && store.getState().selection.nodes.size === 0)) return;
        settle();
        const { nodes, edges } = store.getState().selection;
        const nothing = nodes.size + edges.size === 0 && ui.getState().looking === null;
        ui.setState({ entering: true, listing: null, tab: "details", ...(nothing && { details: true }) });
      },
      undo,
      redo: () => reverse("redo"),
      fit: () => fitAll(flow),
    };
  }, [store, ui, modelId, layer, memory, hidden, navigate, flow, toast, refused]);
}

export type Commands = ReturnType<typeof useCommands>;
