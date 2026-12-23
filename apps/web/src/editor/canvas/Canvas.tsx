import { ContextMenu, MenuItem, MenuSeparator } from "@rudehn/ui";
import { Background, BackgroundVariant, ConnectionMode, ReactFlow, useReactFlow } from "@xyflow/react";
import type { EdgeChangeset, FinalConnectionState, NodeChangeset } from "@xyflow/react";
import { Maximize, Pencil, Plus, Spline, SquareDashed, Trash2 } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, TouchEvent } from "react";
import { useStore } from "zustand";
import type { Point } from "../actions.ts";
import { MIN_ZOOM, useCommands } from "./commands.ts";
import { ConnectionPreview } from "./ConnectionPreview.tsx";
import { ArrowHeads, EdgeLine } from "./EdgeLine.tsx";
import { cardsOf, labelled, linesOf, placesOf, SNAP } from "./elements.ts";
import type { CardNode, LineEdge } from "./elements.ts";
import { NodeCard } from "./NodeCard.tsx";
import { openingViewport } from "./opening.ts";
import type { Size } from "./opening.ts";
import { useEditor } from "./ui.ts";
import { useCoarsePointer } from "./useCoarsePointer.ts";
import { useDrag } from "./useDrag.ts";
import { useLabels } from "./useLabels.ts";
import { useShortcuts } from "./useShortcuts.ts";
import { useTouchGestures } from "./useTouchGestures.ts";

// React Flow reads these out, and calls a connection an edge.
const ARIA_LABELS = {
  "edge.a11yDescription.default":
    "Press enter or space to select a connection. You can then press delete to remove it or escape to cancel.",
};
const NODE_TYPES = { card: NodeCard };
const EDGE_TYPES = { line: EdgeLine };
const MULTI_SELECT = ["Shift", "Meta", "Control"];
const GRID: [number, number] = [SNAP, SNAP];
// Up to this many nodes, all are drawn and a pan only moves them. Beyond it, only those in view are.
const ALL_DRAWN = 600;

/** What a menu was opened on. */
type Target = { node: string } | { edge: string } | { at: Point };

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

export function Canvas() {
  const { store, ui } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const selection = useStore(store, (state) => state.selection);
  const moving = useStore(ui, (state) => state.moving);
  const commands = useCommands();
  const flow = useReactFlow();

  // Filled as nodes without a position turn up. It gives the same answer however often it is asked.
  const [known] = useState(() => new Map<string, Point>());
  const places = placesOf(graph, known);
  const naming = useStore(ui, (state) => state.naming);
  const onlySelectedDrag = useCoarsePointer();
  const nodes = useMemo(
    () => cardsOf(graph, { selection, places, moving, naming, onlySelectedDrag }),
    [graph, selection, places, moving, naming, onlySelectedDrag],
  );
  const lines = useMemo(() => linesOf(graph, selection), [graph, selection]);
  // The room there is, which how the model is first shown depends on.
  const room = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [opening, setOpening] = useState({ viewport: { x: 0, y: 0, zoom: 1 }, size: { width: 0, height: 0 } });
  useLayoutEffect(() => {
    const { clientWidth: width, clientHeight: height } = room.current!;
    setSize({ width, height });
  }, []);
  if (size && opening.size !== size) setOpening({ viewport: openingViewport(nodes, size), size });
  const labels = useLabels(graph, lines, places, moving, opening);
  const edges = useMemo(() => labelled(lines, labels), [lines, labels]);
  useShortcuts(commands, places);

  const boxing = useRef(false);
  const gestures = useTouchGestures(commands.nameOfTarget);
  const drag = useDrag(commands);
  const [target, setTarget] = useState<Target>({ at: { x: 0, y: 0 } });

  const onNodesChange = useCallback(
    (changes: NodeChangeset<CardNode>) => {
      const { selection, select } = store.getState();
      const picked = reselect(selection.nodes, changes);
      if (picked) select({ ...selection, nodes: picked });

      let next: Map<string, Point> | undefined;
      for (const change of changes.toArray()) {
        if (change.type !== "position" || !change.position || !ui.getState().dragging) continue;
        next ??= new Map(ui.getState().moving);
        next.set(change.id, change.position);
      }
      if (next) ui.setState({ moving: next });
    },
    [store, ui],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<LineEdge>) => {
      const { selection, select } = store.getState();
      // A box takes the connections between what is in it, below. React Flow also takes those leading out of it,
      // which would then be deleted without a question.
      const picked = !boxing.current && reselect(selection.edges, changes);
      if (picked) select({ ...selection, edges: picked });
    },
    [store],
  );

  function onSelectionStart() {
    boxing.current = true;
  }

  function onSelectionEnd() {
    boxing.current = false;
    const { graph, selection, select } = store.getState();
    const within = [...graph.edges.values()].filter(
      ({ sourceId, targetId }) => selection.nodes.has(sourceId) && selection.nodes.has(targetId),
    );
    select({ ...selection, edges: new Set(within.map(({ id }) => id)) });
  }

  /** A connection dropped anywhere on a node goes to that node. */
  function onConnectEnd(event: globalThis.MouseEvent | globalThis.TouchEvent, state: FinalConnectionState) {
    const from = state.fromNode?.id;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!from || !point) return;
    const under = document.elementsFromPoint(point.clientX, point.clientY);
    const to = under.map((element) => element.closest<HTMLElement>(".react-flow__node")).find(Boolean)?.dataset.id;
    // Let go on the dot it started from, the drag was taken back.
    const back = to === from && under.some((element) => element.getAttribute("data-handleid") === state.fromHandle?.id);
    if (to && !back) commands.connect(from, to);
  }

  /** Notes what a menu would be about, before it opens. */
  function aim(event: MouseEvent | TouchEvent) {
    const element = event.target as Element;
    const node = element.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    const edge =
      element.closest<HTMLElement>(".react-flow__edge")?.dataset.id ??
      element.closest<HTMLElement>("[data-edge]")?.dataset.edge;
    const point = "touches" in event ? event.touches[0] : event;
    if (node) setTarget({ node });
    else if (edge) setTarget({ edge });
    else if (point) setTarget({ at: flow.screenToFlowPosition({ x: point.clientX, y: point.clientY }, { snapToGrid: false }) });
  }

  /** A menu opened on something that is not selected is about that alone. */
  function onMenu(open: boolean) {
    const { selection, select } = store.getState();
    if (!open) return;
    if ("node" in target && !selection.nodes.has(target.node)) select({ nodes: new Set([target.node]), edges: new Set() });
    if ("edge" in target && !selection.edges.has(target.edge)) select({ nodes: new Set(), edges: new Set([target.edge]) });
  }

  function onDoubleClick(event: MouseEvent) {
    const element = event.target as Element;
    if (commands.nameOfTarget(element)) return;
    if (element.classList.contains("react-flow__pane")) {
      commands.addAt(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false }));
    }
  }

  const several = selection.nodes.size + selection.edges.size > 1;
  const items =
    "at" in target && !several ? (
      <>
        <MenuItem icon={Plus} onClick={() => commands.addAt(target.at)}>
          Add node here
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={SquareDashed} onClick={commands.selectAll}>
          Select all
        </MenuItem>
        <MenuItem icon={Maximize} onClick={commands.fit}>
          Zoom to fit
        </MenuItem>
      </>
    ) : (
      <>
        {"node" in target && !several && (
          <>
            <MenuItem icon={Pencil} onClick={() => commands.rename(target.node)}>
              Rename
            </MenuItem>
            <MenuItem icon={Spline} onClick={() => commands.startConnecting(target.node)}>
              Connect to…
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={Trash2} variant="destructive" onClick={commands.deleteSelected}>
          Delete
        </MenuItem>
      </>
    );

  return (
    <ContextMenu items={items} aria-label="Canvas actions" onOpenChange={onMenu}>
      <div
        data-canvas
        data-several={several || undefined}
        // Where the focus goes when there is no node left to take it.
        tabIndex={-1}
        className="relative min-h-0 min-w-0 flex-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onContextMenuCapture={(event) => {
          // A browser that makes its own contextmenu of a long press has no need of ours. Ours is not trusted, and
          // must leave the press in hand, so that lifting does not click.
          if (event.nativeEvent.isTrusted) gestures.cancel();
          aim(event);
        }}
        onTouchStartCapture={(event) => {
          gestures.onTouchStartCapture(event);
          aim(event);
        }}
        onTouchMoveCapture={gestures.onTouchMoveCapture}
        onTouchEndCapture={gestures.onTouchEndCapture}
        onTouchCancelCapture={gestures.cancel}
        onDoubleClick={onDoubleClick}
        // A second click would select whatever words are nearest.
        onMouseDown={(event) => {
          if (event.detail > 1 && !(event.target as Element).closest("input")) event.preventDefault();
        }}
        onFocus={(event) => {
          const element = event.target as Element;
          if (!element.matches(".react-flow__edge:focus-visible")) return;
          ui.setState({ focusedEdge: element.getAttribute("data-id") });
        }}
        onBlur={() => ui.setState({ focusedEdge: null })}
      >
        <ArrowHeads />
        <div ref={room} className="size-full">
          {size && opening.size === size && <ReactFlow<CardNode, LineEdge>
            aria-label="Canvas"
            ariaLabelConfig={ARIA_LABELS}
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onSelectionStart={onSelectionStart}
            onSelectionEnd={onSelectionEnd}
            onConnectEnd={onConnectEnd}
            onNodeDragStart={drag.onStart}
            onNodeDragStop={drag.onStop}
            onSelectionDragStart={drag.onStart}
            onSelectionDragStop={drag.onStop}
            connectionLineComponent={ConnectionPreview}
            connectionMode={ConnectionMode.Loose}
            connectOnClick={false}
            snapToGrid
            snapGrid={GRID}
            defaultViewport={opening.viewport}
            minZoom={MIN_ZOOM}
            maxZoom={2}
            onlyRenderVisibleElements={graph.nodes.size > ALL_DRAWN}
            zoomOnDoubleClick={false}
            // The keyboard is handled in useShortcuts, where Enter names and a held arrow is one change.
            disableKeyboardA11y
            deleteKeyCode={null}
            // Space selects the node in focus, and a drag pans without it.
            panActivationKeyCode={null}
            multiSelectionKeyCode={MULTI_SELECT}
            elevateEdgesOnSelect={false}
          >
            <Background variant={BackgroundVariant.Dots} gap={SNAP * 3} size={1.5} />
          </ReactFlow>}
        </div>
        {graph.nodes.size === 0 && (
          <p className="pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-sm text-muted-foreground">
            <span className="pointer-coarse:hidden">
              Double-click anywhere, or press <kbd className="rounded-sm border border-border bg-card px-1.5 font-sans">N</kbd>, to add the first node.
            </span>
            <span className="hidden pointer-coarse:inline">Tap Add node to start the model.</span>
          </p>
        )}
      </div>
    </ContextMenu>
  );
}
