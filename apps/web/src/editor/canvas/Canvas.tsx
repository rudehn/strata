import { placesOf, SNAP } from "@strata/core";
import { ContextMenu, MenuItem, MenuSeparator } from "@rudehn/ui";
import { Background, BackgroundVariant, ConnectionMode, ReactFlow, useReactFlow, useReactFlowStoreApi } from "@xyflow/react";
import type { EdgeChangeset, FinalConnectionState, NodeChangeset } from "@xyflow/react";
import { Copy, CornerLeftUp, FolderInput, List, Locate, LocateFixed, Maximize, Pencil, Plus, Spline, SquareArrowOutDownRight, SquareDashed, Trash2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, FocusEvent, MouseEvent, TouchEvent } from "react";
import { isMore } from "@strata/core";
import type { LayerView, Point } from "@strata/core";
import { useStore } from "zustand";
import { placeStandIns, STAND_IN } from "@strata/core/drawing";
import { nameOf } from "../actions.ts";
import { keptViewport, previewed } from "../arrange/preview.ts";
import { useSlide } from "../arrange/useSlide.ts";
import { useRefuse } from "../notices.ts";
import { ariaShortcuts, shortcut } from "../keys.ts";
import type { ShortcutId } from "../keys.ts";
import { graphFor, viewOf, whereIs } from "../layer.ts";
import type { Selection } from "../store.ts";
import { cardsInBox, inModel } from "./box.ts";
import { useCommands } from "./commands.ts";
import { ConnectionPreview } from "./ConnectionPreview.tsx";
import { ArrowHeads, EdgeLine } from "./EdgeLine.tsx";
import { boxesOf, cardsOf, ghostCards, inReadingOrder, insideEach, isSelected, keptEdges, linesOf, MIN_ZOOM, place } from "./elements.ts";
import type { CardNode, LineEdge } from "./elements.ts";
import { NodeCard } from "./NodeCard.tsx";
import { onCanvas } from "./onCanvas.ts";
import { overLines } from "./overLines.ts";
import { useProposed } from "./useProposed.ts";
import { ProposedCard } from "./ProposedCard.tsx";
import { lineEnds } from "./lineWords.ts";
import { openingViewport, READABLE } from "./opening.ts";
import type { Size } from "./opening.ts";
import { reveal, roomOnCanvas } from "../panel/usePanelPlacement.ts";
import { StandIn } from "./StandIn.tsx";
import { MoreCard } from "./MoreCard.tsx";
import { useKeptCard } from "./useKeptCard.ts";
import { isPlacing, revealEnds, show } from "./focus.ts";
import { useEditor } from "./ui.ts";
import { useCoarsePointer } from "./useCoarsePointer.ts";
import { AwayEnd } from "./AwayEnd.tsx";
import { takeAlong } from "./takeAlong.ts";
import { useCulled } from "./useCulled.ts";
import { everyCard, keepCards } from "./everyCard.ts";
import { useDrag } from "./useDrag.ts";
import { useLabels } from "./useLabels.ts";
import { useRoutes } from "./useRoutes.ts";
import { useShortcuts } from "./useShortcuts.ts";
import { useTouchGestures } from "./useTouchGestures.ts";

// React Flow reads these out, and calls a connection an edge.
const ARIA_LABELS = {
  "edge.a11yDescription.default":
    "Press enter or space to select a connection. You can then press delete to remove it or escape to cancel.",
};
const NODE_TYPES = { card: NodeCard, standIn: StandIn, more: MoreCard, away: AwayEnd, ghost: ProposedCard };
const EDGE_TYPES = { line: EdgeLine };
const MULTI_SELECT = ["Shift", "Meta", "Control"];
const GRID: [number, number] = [SNAP, SNAP];
// How far a mouse may move between press and lift for it still to be a click.
const CLICK_SLOP = 5;

/** What a menu was opened on. */
type Target = { node: string } | { edge: string } | { at: Point };

/** A thing in a menu that keys do too, which it says. */
function Item({ keyed, children, ...props }: ComponentProps<typeof MenuItem> & { keyed: ShortcutId }) {
  return (
    <MenuItem {...props} aria-keyshortcuts={ariaShortcuts(keyed)}>
      {children}
      {/* Said by the attribute, and so not part of what the item is called. */}
      <kbd aria-hidden="true" className="ml-auto pl-4 font-sans text-xs text-muted-foreground">
        {shortcut(keyed)}
      </kbd>
    </MenuItem>
  );
}

/** Whether it is the button on a card that says what is inside, which opens the node. */
const isOpenButton = (target: EventTarget) => (target as Element).closest("[data-open-inside]") !== null;

/**
 * Whether it is on a card for outside, and not on a dot that a connection is drawn from. A drag that starts there moves
 * nothing, neither the card nor the view, which React Flow would pan: the press is kept from it. Of fingers only the
 * first is, as two zoom from anywhere, and the zoom takes in both when the second comes down.
 */
const onOutside = (target: EventTarget) =>
  (target as Element).closest(".react-flow__node-standIn, .react-flow__node-more") !== null &&
  (target as Element).closest(".react-flow__handle") === null;

/** `set` with every change of a changeset's to what is selected. */
function reselect(set: ReadonlySet<string>, changes: NodeChangeset | EdgeChangeset): ReadonlySet<string> | undefined {
  let next: Set<string> | undefined;
  for (const change of changes.toArray()) {
    if (change.type !== "select" || change.selected === set.has(change.id)) continue;
    next ??= new Set(set);
    if (change.selected) next.add(change.id);
    else next.delete(change.id);
  }
  return next;
}

/**
 * Whether these changes pick something in place of what was picked, as a plain click does. React Flow says to let go
 * only of what it has, which in a large layer is not all that may be selected.
 *
 * @param several Whether a key is held that adds to the selection.
 */
function replaces(changes: NodeChangeset | EdgeChangeset, several: boolean, held: (id: string) => boolean): boolean {
  return !several && changes.toArray().some((change) => change.type === "select" && change.selected && !held(change.id));
}

/** The selection with every connection of the line with this id in it, or out of it. */
function withLine(edges: Set<string>, view: LayerView, id: string, picked: boolean): void {
  for (const edge of view.lines.find((line) => line.id === id)?.edges ?? []) {
    if (picked) edges.add(edge.id);
    else edges.delete(edge.id);
  }
}

/**
 * The selected connections that are drawn as selected. What is picked on the canvas replaces what was picked without
 * being seen there, as one of several drawn as one line can be, from the panel.
 */
function seen(view: LayerView, selection: Selection): Set<string> {
  return new Set(view.lines.filter((line) => isSelected(line, selection)).flatMap(({ edges }) => edges.map(({ id }) => id)));
}

export function Canvas() {
  const { store, ui, layer, memory, hidden } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const selection = useStore(store, (state) => state.selection);
  const moving = useStore(ui, (state) => state.moving);
  const commands = useCommands();
  const refused = useRefuse();
  const flow = useReactFlow();
  const { optionsStore, selectionStore, viewportStore } = useReactFlowStoreApi();

  const unseen = useStore(hidden, (state) => state.types);
  const saved = viewOf(graph, layer, unseen);
  const previewing = useStore(ui, (state) => state.arranging !== null);
  const preview = useStore(ui, (state) => state.arranging?.shown?.places);

  // Filled as nodes without a position turn up. It gives the same answer however often it is asked.
  const places = placesOf(saved.nodes, memory.places);
  // With its cards where a preview has them, which all that is drawn goes by.
  const view = useMemo(() => previewed(saved, preview), [saved, preview]);
  const savedPlaces = useMemo(() => {
    if (!preview) return undefined;
    const boxes = boxesOf(saved.nodes, places);
    return new Map<string, Point>([...boxes, ...placeStandIns(saved, boxes)]);
  }, [saved, places, preview]);
  const settled = useMemo(() => boxesOf(view.nodes, places), [view, places]);
  const standIns = useMemo(() => placeStandIns(view, settled), [view, settled]);
  // The stand-ins' too, which connections and their names run to.
  const boxes = useMemo(
    () => new Map([...settled, ...[...standIns].map(([id, at]) => [id, { ...at, ...STAND_IN, round: true }] as const)]),
    [settled, standIns],
  );
  // An open proposal is drawn over all of this, and moves none of it.
  const { proposed, overlay, drawn: drawnProposal, allBoxes } = useProposed(graph, view, layer, memory.places, boxes, unseen);
  const onlyProposed = layer !== null && !graph.nodes.has(layer);
  const open = layer === null ? undefined : graphFor(graph, proposed, layer).nodes.get(layer);
  const naming = useStore(ui, (state) => state.naming);
  const onlySelectedDrag = useCoarsePointer();
  const listing = useStore(ui, (state) => state.listing);
  const looking = useStore(ui, (state) => state.looking);
  // The open node's own card says nothing of what is in it, which is what is on screen.
  const outsideInside = useMemo(() => insideEach(graph.nodes, view.standIns, layer), [graph.nodes, view, layer]);
  const said = useMemo(() => {
    if (!drawnProposal) return undefined;
    const copied = new Set(drawnProposal.cards.flatMap(({ kind, node }) => (kind === "moved" ? [node.id] : [])));
    return { marks: overlay.marks, copied, inside: overlay.inside };
  }, [overlay, drawnProposal]);
  const cards = useMemo(
    () =>
      cardsOf(view, {
        selection, places, standIns, open, moving, naming, onlySelectedDrag, listing, looking, outsideInside, proposed: said,
        saved: savedPlaces,
      }),
    [view, selection, places, standIns, open, moving, naming, onlySelectedDrag, listing, looking, outsideInside, said, savedPlaces],
  );
  const copies = useMemo(
    () => drawnProposal && ghostCards(drawnProposal.cards, (node) => !graph.nodes.has(node.id), open),
    [drawnProposal, graph, open],
  );
  const nodes = useMemo(() => (copies?.length ? [...cards, ...copies].sort(inReadingOrder) : cards), [cards, copies]);
  const own = useMemo(() => linesOf(graph, view, selection, memory), [graph, view, selection, memory]);
  const lines = useMemo(
    () => (drawnProposal ? overLines(own, view, overlay.marks, drawnProposal, graph, proposed) : own),
    [own, view, overlay, drawnProposal, graph, proposed],
  );
  const ends = useMemo(
    () => (drawnProposal?.lines.length ? [...view.lines, ...drawnProposal.lines] : view.lines),
    [view, drawnProposal],
  );
  // The room there is, which how the model is first shown depends on.
  const room = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const attach = useCallback((element: HTMLDivElement | null) => {
    room.current = element;
    setMounted(element !== null);
    // Said to be taken, a finger's moves on a card for outside, which nothing else does once the zoom is not told of
    // it: or the browser counts them a scroll of its own, and will not give up a pinch that follows. Listened for here,
    // as React's own listener cannot say so.
    element?.addEventListener("touchmove", (event) => onOutside(event.target!) && event.preventDefault(), { passive: false });
  }, []);
  const [size, setSize] = useState<Size | null>(null);
  const [opening, setOpening] = useState({ viewport: { x: 0, y: 0, zoom: 1 }, size: { width: 0, height: 0 } });
  // Measured a drawing later than the first, by when the panel has closed or opened for what is selected here.
  useLayoutEffect(() => {
    if (mounted) setSize(roomOnCanvas(room.current!));
  }, [mounted]);
  // Said on the canvas when it is too far out for names to be read. The button on a card is then not there: the card is a
  // few pixels of screen, and a click on it is a click on the card.
  useEffect(() => {
    const look = () => {
      const far = viewportStore.getState().transform[2] < READABLE;
      room.current?.toggleAttribute("data-far", far);
      // Where the button has the keyboard, its card has it from here.
      const focused = document.activeElement;
      if (far && focused && room.current?.contains(focused) && isOpenButton(focused)) {
        focused.closest<HTMLElement>(".react-flow__node")?.focus({ preventScroll: true });
      }
    };
    look();
    return viewportStore.subscribe(look);
  }, [viewportStore]);
  if (size && opening.size !== size) {
    setOpening({ viewport: memory.viewportOf(layer) ?? openingViewport(nodes, size), size });
  }
  // How the layer is left, for coming back to. Until it has been drawn there is nothing to keep.
  const drawn = useRef(false);
  // The frame in which it shows what it was opened for.
  const showing = useRef<number>(undefined);
  useLayoutEffect(
    () => () => {
      // A layer that has been left shows nothing: the view is the next layer's.
      if (showing.current !== undefined) cancelAnimationFrame(showing.current);
      if (drawn.current) memory.keepViewport(layer, keptViewport(ui.getState(), flow));
      memory.draws(undefined);
    },
    [flow, memory, layer, ui],
  );

  /** Once drawn, shows what the layer was opened for. */
  function onInit() {
    drawn.current = true;
    memory.draws(layer);
    const target = memory.takeShown();
    if (!target) return;
    showing.current = requestAnimationFrame(() => show(flow, store.getState().graph, layer, hidden.getState().types, target));
  }
  const routes = useRoutes(ends, allBoxes, moving, opening);
  const labels = useLabels(lines, allBoxes, moving, opening, routes);
  const lead = useStore(ui, (state) => state.drag?.lead ?? null);
  useSlide(room, preview, boxes, lead !== null || moving.size > 0);
  const [focusedNode, setFocusedNode] = useState<string | null>(null);
  const focusedEdge = useStore(ui, (state) => state.focusedEdge);
  useLayoutEffect(() => {
    keepCards(nodes);
    // None are left behind for whatever is open next.
    return () => keepCards([]);
  }, [nodes]);
  const drawnNow = useCulled(nodes, lines, allBoxes, routes, { focusedNode, focusedEdge, naming, lead, moving }, opening);
  const edges = useMemo(() => place(drawnNow.edges, routes, labels), [drawnNow.edges, routes, labels]);
  useShortcuts(commands, places);
  const keepCard = useKeptCard(view);

  // Another tab may move what is selected out of the layer, or add to a selected line, so that what is selected could be
  // deleted without being seen.
  const viewBefore = useRef(view);
  useEffect(() => {
    const before = viewBefore.current;
    viewBefore.current = view;
    const { selection, select } = store.getState();
    const nodes = [...selection.nodes].filter((id) => view.nodes.some((node) => node.id === id));
    const edges = keptEdges(before, view, selection);
    if (nodes.length < selection.nodes.size || edges.length < selection.edges.size) {
      select({ nodes: new Set(nodes), edges: new Set(edges) });
    }
  }, [store, view]);

  const boxing = useRef(false);
  // Whether the first click of the two that make a double click was on this canvas.
  const clickedHere = useRef(false);
  // Heard from the whole window, as what a first click is on may be gone by the second, which then lands here: a
  // message's button or one of the bar's. Before anything else has a say.
  useLayoutEffect(() => {
    function note(event: globalThis.MouseEvent) {
      if (event.detail === 1) clickedHere.current = room.current?.contains(event.target as Node) ?? false;
    }
    window.addEventListener("mousedown", note, true);
    return () => window.removeEventListener("mousedown", note, true);
  }, []);
  // What had the keyboard when the window lost it, which gets it again when the window does.
  const leftWithWindow = useRef<Element>(null);
  const gestures = useTouchGestures(commands.openTarget);
  const drag = useDrag(commands);
  const [target, setTarget] = useState<Target>({ at: { x: 0, y: 0 } });
  // The same, to be had at once: a menu opened by the keyboard is said to be open before the canvas is drawn again.
  const aimed = useRef(target);

  const onNodesChange = useCallback(
    (changes: NodeChangeset<CardNode>) => {
      if (ui.getState().arranging) return;
      const { graph, selection, select } = store.getState();
      const several = optionsStore.getState().multiSelectionActive;
      const anew = replaces(changes, several, (id) => selection.nodes.has(id));
      // What a box takes is worked out below, from all the cards.
      const picked = boxing.current ? null : reselect(anew ? new Set() : selection.nodes, changes);
      if (picked) {
        const edges = anew ? new Set<string>() : seen(viewOf(graph, layer, hidden.getState().types), selection);
        select({ nodes: picked, edges });
      }

      const { drag } = ui.getState();
      if (!drag) return;
      const moved = changes
        .toArray()
        .flatMap((change) => (change.type === "position" && change.position ? [[change.id, change.position] as const] : []));
      if (moved.length === 0) return;
      const next = new Map(ui.getState().moving);
      takeAlong(next, moved, drag, selection.nodes);
      ui.setState({ moving: next });
    },
    [store, ui, layer, hidden, optionsStore],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<LineEdge>) => {
      // A box takes the connections between what is in it, below. React Flow also takes those leading out of it,
      // which would then be deleted without a question.
      if (boxing.current || ui.getState().arranging) return;
      const { graph, selection, select } = store.getState();
      const view = viewOf(graph, layer, hidden.getState().types);
      const anew = replaces(changes, optionsStore.getState().multiSelectionActive, (id) => {
        const line = view.lines.find((drawn) => drawn.id === id);
        return line !== undefined && isSelected(line, selection);
      });
      let edges: Set<string> | undefined;
      for (const change of changes.toArray()) {
        if (change.type !== "select") continue;
        edges ??= anew ? new Set() : seen(view, selection);
        withLine(edges, view, change.id, change.selected);
      }
      if (edges) select({ nodes: anew ? new Set() : selection.nodes, edges });
    },
    [store, ui, layer, hidden, optionsStore],
  );

  // React Flow looks for what is in a box only among the cards it has, so the box is followed and looked into here.
  useEffect(
    () =>
      selectionStore.subscribe(({ userSelectionRect }) => {
        if (!boxing.current || !userSelectionRect || ui.getState().arranging) return;
        const taken = cardsInBox(everyCard(), inModel(userSelectionRect, viewportStore.getState().transform));
        const { selection, select } = store.getState();
        if (taken.length === selection.nodes.size && taken.every((id) => selection.nodes.has(id))) return;
        select({ nodes: new Set(taken), edges: new Set() });
      }),
    [store, ui, selectionStore, viewportStore],
  );

  // React Flow keeps the start of a box when Shift is let go of before a mouse button that never moved, and after a
  // cancelled touch. The next Shift would then draw a box after a pointer with no button down.
  useEffect(() => {
    function letGo() {
      if (!optionsStore.getState().userSelectionActive) selectionStore.setState({ userSelectionRect: null });
    }
    // Once React Flow has had the event.
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", letGo);
    return () => {
      window.removeEventListener("pointerup", letGo);
      window.removeEventListener("pointercancel", letGo);
    };
  }, [optionsStore, selectionStore]);

  // During a preview nothing on the canvas is selected, opened or added to: what it is given is for looking at.
  function onSelectionStart() {
    if (previewing) return;
    boxing.current = true;
    // A box starts from nothing. React Flow has let go of what it has; this lets go of the rest.
    store.getState().select({ nodes: new Set(), edges: new Set() });
  }

  function onSelectionEnd() {
    // The box is let go of whatever else is going on, or clicks would go on being taken for part of it.
    boxing.current = false;
    if (previewing) return;
    const { graph, selection, select } = store.getState();
    const within = viewOf(graph, layer, hidden.getState().types).lines.filter(
      ({ sourceId, targetId }) => selection.nodes.has(sourceId) && selection.nodes.has(targetId),
    );
    select({ ...selection, edges: new Set(within.flatMap(({ edges }) => edges.map(({ id }) => id))) });
  }

  // Where the mouse was pressed, and whether on a card for outside.
  const pressed = useRef({ x: 0, y: 0, outside: false });

  /**
   * A press on a card for outside that went somewhere was a drag, wherever it was let go. No pan is there to keep the
   * click of it back. A click made by a key has had no press.
   */
  function onClickCapture(event: MouseEvent) {
    const { x, y, outside } = pressed.current;
    if (event.detail > 0 && outside && Math.hypot(event.clientX - x, event.clientY - y) > CLICK_SLOP) {
      event.stopPropagation();
    }
  }

  /** A click on nothing lets everything go, also what React Flow does not know to be selected. */
  function onPaneClick() {
    if (previewing) return;
    ui.setState({ listing: null, looking: null });
    store.getState().select({ nodes: new Set(), edges: new Set() });
  }

  /**
   * A node outside cannot be selected, so a click on its card looks at it. A "more" card has what it stands for listed.
   */
  function onNodeClick(event: MouseEvent, node: CardNode) {
    if (previewing) return;
    if (node.type === "ghost") {
      // Its button is all of it that takes a click.
      if (event.detail <= 1) commands.openProposed(node.data.ghost!.node.id);
    } else if (isOpenButton(event.target)) {
      // Not the second click of two, which lands on whatever the first one brought there. With a key held that adds to
      // the selection, the click is for that.
      if (event.detail <= 1 && !event.shiftKey && !event.metaKey && !event.ctrlKey) commands.openNode(node.id);
    } else if (node.type === "standIn") commands.look(node.id);
    else if (isMore(node.id)) commands.list(node.id);
  }

  /** A connection dropped anywhere on a node goes to that node. */
  function onConnectEnd(event: globalThis.MouseEvent | globalThis.TouchEvent, state: FinalConnectionState) {
    if (previewing) return;
    const from = state.fromNode?.id;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!from || !point) return;
    const under = onCanvas(point.clientX, point.clientY);
    const to = under.map((element) => element.closest<HTMLElement>(".react-flow__node")).find(Boolean)?.dataset.id;
    // Let go on the dot it started from, the drag was taken back.
    const back = to === from && under.some((element) => element.getAttribute("data-handleid") === state.fromHandle?.id);
    if (!to || back) return;
    // The way on from here by mouse, keyboard and finger alike.
    const byName = { label: "Connect to…", onClick: () => commands.startConnecting(from) };
    if (isMore(to)) return refused("That card stands for several nodes.", undefined, byName);
    commands.connect(from, to);
  }

  /**
   * What the keyboard comes to is brought into view, a card or both ends of a line, and a line is marked. A click or a
   * touch shows no focus, and so moves nothing.
   */
  function onFocus(event: FocusEvent) {
    const element = event.target;
    keepCard(element);
    const back = element === leftWithWindow.current;
    leftWithWindow.current = null;
    // The button on a card is the card's, as far as the view goes.
    const holder = isOpenButton(element) ? element.closest(".react-flow__node")! : element;
    // Drawn for as long as it has the keyboard, wherever the view goes.
    setFocusedNode(holder.matches(".react-flow__node") ? holder.getAttribute("data-id") : null);
    if (!element.matches(":focus-visible") || !holder.matches(".react-flow__node, .react-flow__edge")) return;
    const id = holder.getAttribute("data-id")!;
    const line = holder.matches(".react-flow__edge");
    if (line) ui.setState({ focusedEdge: id });
    // Not for a window come back to, which may have been left with the view somewhere else.
    if (back || isPlacing() || ui.getState().drag || ui.getState().asLeft) return;
    if (!line) return reveal(flow, id, true);
    const focused = view.lines.find((each) => each.id === id);
    if (focused) revealEnds(flow, focused);
  }

  function onBlur(event: FocusEvent) {
    // It is still the active element when it is the window that has lost the keyboard.
    leftWithWindow.current = event.target === document.activeElement ? event.target : null;
    if (!leftWithWindow.current) setFocusedNode(null);
    ui.setState({ focusedEdge: null });
  }

  /** Notes what a menu would be about, before it opens. */
  function aim(event: MouseEvent | TouchEvent) {
    const element = event.target as Element;
    const node = element.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    const edge =
      element.closest<HTMLElement>(".react-flow__edge")?.dataset.id ??
      element.closest<HTMLElement>("[data-edge]")?.dataset.edge;
    const point = "touches" in event ? event.touches[0] : event;
    let next: Target;
    if (node) next = { node };
    else if (edge) next = { edge };
    else if (point) next = { at: flow.screenToFlowPosition({ x: point.clientX, y: point.clientY }, { snapToGrid: false }) };
    else return;
    aimed.current = next;
    setTarget(next);
  }

  /** A menu opened on something that is not selected is about that alone. */
  function onMenu(open: boolean) {
    const { selection, select } = store.getState();
    const target = aimed.current;
    if (!open) return;
    if ("node" in target && !selection.nodes.has(target.node) && !isStandIn(target.node)) {
      select({ nodes: new Set([target.node]), edges: new Set() });
    }
    if ("edge" in target) {
      const edges = new Set<string>();
      withLine(edges, view, target.edge, true);
      if ([...edges].some((id) => !selection.edges.has(id))) select({ nodes: new Set(), edges });
    }
  }

  function onDoubleClick(event: MouseEvent) {
    if (previewing) return;
    const element = event.target as Element;
    // Two clicks of which the first opened this layer are no double click here, and neither are two on the button.
    if (!clickedHere.current || isOpenButton(element)) return;
    if (commands.openTarget(element)) return;
    if (element.classList.contains("react-flow__pane")) {
      const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
      // What is proposed lets the pointer through, but a node added under it would not be seen.
      const covered = drawnProposal?.cards.some(
        ({ box }) => at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height,
      );
      if (!covered) commands.addAt(at);
    }
  }

  /** Whether the card is for what is outside the layer, a "more" card included. */
  const isStandIn = (id: string) => isMore(id) || view.standIns.some((node) => node.id === id);
  const several = selection.nodes.size + selection.edges.size > 1;
  // Whether what the menu is about has nodes in it, which a connection opened on its own does not.
  const onEdge = "edge" in target && !view.lines.find(({ id }) => id === target.edge)?.edges.every(({ id }) => selection.edges.has(id));
  const ofNodes = !onEdge && ("node" in target ? !isStandIn(target.node) : selection.nodes.size > 0);
  // The line a menu is about, unless it is part of a larger selection, which the menu is then about.
  const line = "edge" in target ? view.lines.find(({ id }) => id === target.edge) : undefined;
  const lineAlone = line && (onEdge || (selection.nodes.size === 0 && selection.edges.size === line.edges.length));
  const reached = lineAlone ? lineEnds(graph, line) : [];
  const deleteItem = (
    <Item keyed="delete" icon={Trash2} variant="destructive" onClick={commands.deleteSelected}>
      Delete
    </Item>
  );
  const items = lineAlone ? (
    <>
      {reached.map((end) => {
        // Two of the same name are told apart by where they are.
        const alike = reached.some((other) => other !== end && nameOf(other) === nameOf(end));
        const text = `Go to ${nameOf(end)}${alike ? `, ${whereIs(graph, end)}` : ""}`;
        return (
          <MenuItem key={end.id} icon={LocateFixed} className="py-1.5" onClick={() => commands.showWhere(end.id)}>
            {/* Over more lines rather than cut short, as two long names may differ only at their ends. */}
            <span className="max-w-64 min-w-0 wrap-anywhere">{text}</span>
          </MenuItem>
        );
      })}
      {line.edges.length === 1 ? (
        <Item keyed="enter" icon={Pencil} onClick={() => commands.nameLine(line.id)}>
          Rename
        </Item>
      ) : (
        <Item keyed="enter" icon={List} onClick={() => commands.nameLine(line.id)}>
          List connections
        </Item>
      )}
      <MenuSeparator />
      {deleteItem}
    </>
  ) :
    "node" in target && isMore(target.node) ? (
      <Item keyed="enter" icon={List} onClick={() => commands.openNode(target.node)}>
        List connections
      </Item>
    ) : "at" in target && !several ? (
      <>
        {!onlyProposed && (
          <>
            <MenuItem icon={Plus} onClick={() => commands.addAt(target.at)}>
              Add node here
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        <Item keyed="selectAll" icon={SquareDashed} onClick={commands.selectAll}>
          Select all
        </Item>
        <Item keyed="fit" icon={Maximize} onClick={commands.fit}>
          Zoom to fit
        </Item>
      </>
    ) : (
      <>
        {/* The open node's own card stands for what is on screen already. */}
        {"node" in target && (!several || isStandIn(target.node)) && target.node !== layer && (
          <Item keyed="open" icon={SquareArrowOutDownRight} onClick={() => commands.openNode(target.node)}>
            Open
          </Item>
        )}
        {"node" in target && isStandIn(target.node) && (
          <MenuItem icon={Locate} onClick={() => commands.showWhere(target.node)}>
            Show where it is
          </MenuItem>
        )}
        {"node" in target && !several && !isStandIn(target.node) && (
          <>
            <Item keyed="enter" icon={Pencil} onClick={() => commands.rename(target.node)}>
              Rename
            </Item>
            <Item keyed="connect" icon={Spline} onClick={() => commands.startConnecting(target.node)}>
              Connect to…
            </Item>
            <MenuSeparator />
          </>
        )}
        {ofNodes && (
          <>
            <Item keyed="duplicate" icon={Copy} onClick={commands.duplicate}>
              Duplicate
            </Item>
            <Item keyed="moveInto" icon={FolderInput} onClick={commands.startMoving}>
              Move into…
            </Item>
            {layer !== null && (
              <MenuItem icon={CornerLeftUp} onClick={commands.moveOut}>
                Move out
              </MenuItem>
            )}
            <MenuSeparator />
          </>
        )}
        {"node" in target && isStandIn(target.node) ? (
          <Item keyed="connect" icon={Spline} onClick={() => commands.startConnecting(target.node)}>
            Connect to…
          </Item>
        ) : (
          deleteItem
        )}
      </>
    );

  return (
    <ContextMenu items={items} aria-label="Canvas actions" onOpenChange={onMenu}>
      <div
        data-canvas
        data-several={several || undefined}
        data-previewing={previewing || undefined}
        // Where the focus goes when there is no node left to take it.
        tabIndex={-1}
        className="relative min-h-0 min-w-0 flex-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onContextMenuCapture={(event) => {
          // No menu, the browser's own neither.
          if (previewing) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          // A browser that makes its own contextmenu of a long press has no need of ours. Ours is not trusted, and
          // must leave the press in hand, so that lifting does not click.
          if (event.nativeEvent.isTrusted) gestures.cancel();
          aim(event);
        }}
        onTouchStartCapture={(event) => {
          gestures.onTouchStartCapture(event);
          aim(event);
          if (event.touches.length === 1 && onOutside(event.target)) event.stopPropagation();
        }}
        onTouchMoveCapture={gestures.onTouchMoveCapture}
        onTouchEndCapture={gestures.onTouchEndCapture}
        onTouchCancelCapture={gestures.cancel}
        onDoubleClick={onDoubleClick}
        onMouseDownCapture={(event) => {
          pressed.current = { x: event.clientX, y: event.clientY, outside: onOutside(event.target) };
          // A second click would select whatever words are nearest.
          if (event.detail > 1 && !(event.target as Element).closest("input")) event.preventDefault();
          if (onOutside(event.target)) event.stopPropagation();
        }}
        onClickCapture={onClickCapture}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <ArrowHeads />
        <div ref={attach} className="size-full">
          {size && opening.size === size && <ReactFlow<CardNode, LineEdge>
            aria-label="Canvas"
            ariaLabelConfig={ARIA_LABELS}
            nodes={drawnNow.nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onSelectionStart={onSelectionStart}
            onSelectionEnd={onSelectionEnd}
            onPaneClick={onPaneClick}
            onNodeClick={onNodeClick}
            onConnectEnd={onConnectEnd}
            onNodeDragStart={(_, node) => drag.onStart(node.id, settled)}
            onNodeDragStop={drag.onStop}
            // The box round several is what is held here, so any card of them will do.
            onSelectionDragStart={(_, [first]) => first && drag.onStart(first.id, settled)}
            onSelectionDragStop={drag.onStop}
            connectionLineComponent={ConnectionPreview}
            connectionMode={ConnectionMode.Loose}
            connectOnClick={false}
            snapToGrid
            snapGrid={GRID}
            defaultViewport={opening.viewport}
            onInit={onInit}
            minZoom={MIN_ZOOM}
            maxZoom={2}
            zoomOnDoubleClick={false}
            // The keyboard is handled in useShortcuts, where Enter names and a held arrow is one change.
            disableKeyboardA11y
            deleteKeyCode={null}
            // onFocus does this, clear of what lies over the canvas, and only for the keyboard.
            autoPanOnNodeFocus={false}
            // Space selects the node in focus, and a drag pans without it.
            panActivationKeyCode={null}
            multiSelectionKeyCode={MULTI_SELECT}
            // With no box to draw, a drag pans whatever is held.
            selectionKeyCode={previewing ? null : "Shift"}
            elevateEdgesOnSelect={false}
          >
            <Background variant={BackgroundVariant.Dots} gap={SNAP * 3} size={1.5} />
          </ReactFlow>}
        </div>
        {view.nodes.length === 0 && !onlyProposed && !drawnProposal?.cards.length && (
          // Higher on a phone, where the panel lies over the bottom half.
          <p className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-sm wrap-anywhere text-muted-foreground max-sm:top-1/5">
            {open && `Nothing is inside ${nameOf(open)} yet. `}
            <span className="pointer-coarse:hidden">
              Double-click anywhere, or press <kbd className="rounded-sm border border-border bg-card px-1.5 font-sans">N</kbd>, to add {open ? "a node" : "the first node"}.
            </span>
            <span className="hidden pointer-coarse:inline">Tap Add node to {open ? "add one" : "start the model"}.</span>
          </p>
        )}
      </div>
    </ContextMenu>
  );
}
