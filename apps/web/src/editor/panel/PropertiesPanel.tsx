// What is selected, to read and edit: a node, a connection, a number of things, or the model itself.
import { Button, cn, SidePanel, Tab, Tabs, TabsList, TabsPanel } from "@rudehn/ui";
import { modelSchema, operationSchema } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, LayerId, MoreId, PropertyPatch } from "@strata/core";
import { useReactFlow } from "@xyflow/react";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Copy, CornerLeftUp, FolderInput, Locate, Spline, SquareArrowOutDownRight, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode, UIEvent } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { compareNames } from "../../lib/order.ts";
import { isPhone } from "../../lib/phone.ts";
import { nameOf } from "../actions.ts";
import { useCommands } from "../canvas/commands.ts";
import { useChatSettings } from "../chatSettings.ts";
import { lineWords } from "../canvas/lineWords.ts";
import { focusNode, useKeptKeys, useKeptRow } from "../canvas/focus.ts";
import { useEditor } from "../canvas/ui.ts";
import { viewOf } from "../layer.ts";
import { BETWEEN_TAPS } from "../press.ts";
import type { EditorState, Selection } from "../store.ts";
import { DescriptionSwitch } from "./DescriptionSwitch.tsx";
import { DescriptionField, NameField, TypeField } from "./fields.tsx";
import { LookFields } from "./LookFields.tsx";
import { PropertyList } from "./PropertyList.tsx";
import type { Suggestion } from "./PropertyList.tsx";
import type { PropertyKind } from "./PropertyValueInput.tsx";
import type { Parsed } from "./useDraft.ts";
import { ChatTab } from "./ChatTab.tsx";
import { Connections, count, End, FromInside, Heading, More, Own, Selected } from "./ConnectionLists.tsx";
import { useKeyboardRoom } from "./useKeyboardRoom.ts";
import { reveal, revealBoth, revealLine, usePanelOpen } from "./usePanelPlacement.ts";

type Subject =
  | { kind: "node" | "edge"; id: string }
  | { kind: "several" }
  | { kind: "model" }
  | { kind: "more"; id: MoreId }
  | { kind: "own"; id: "own" };

const TITLES = { node: "Node", edge: "Connection", several: "Selection", model: "Model", own: "Not shown here" };

/**
 * With nothing selected: what was asked to be listed, or the node outside that was looked at, or else, if details were
 * asked for, those of the open node, or of the model at the top.
 */
function subjectOf(
  { nodes, edges }: Selection,
  listing: MoreId | "own" | null,
  looking: string | null,
  details: boolean,
  layer: LayerId,
): Subject | null {
  const total = nodes.size + edges.size;
  if (total > 1) return { kind: "several" };
  for (const id of nodes) return { kind: "node", id };
  for (const id of edges) return { kind: "edge", id };
  if (listing) return listing === "own" ? { kind: "own", id: listing } : { kind: "more", id: listing };
  if (looking !== null) return { kind: "node", id: looking };
  if (!details) return null;
  return layer === null ? { kind: "model" } : { kind: "node", id: layer };
}

const sorted = (values: Iterable<string>) => [...new Set(values)].filter(Boolean).sort(compareNames);

/** The names on other things of the same type, each with the kind it most often has. */
function suggestionsFor(things: Iterable<GraphNode | GraphEdge>, thing: GraphNode | GraphEdge): Suggestion[] {
  const uses = new Map<string, Map<PropertyKind, number>>();
  for (const other of things) {
    if (other.id === thing.id || other.type !== thing.type) continue;
    for (const [name, { kind }] of Object.entries(other.properties)) {
      const kinds = uses.get(name) ?? new Map<PropertyKind, number>();
      uses.set(name, kinds.set(kind, (kinds.get(kind) ?? 0) + 1));
    }
  }
  return [...uses]
    .map(([name, kinds]) => ({ name, kind: [...kinds].sort((a, b) => b[1] - a[1])[0]![0] }))
    .sort((a, b) => compareNames(a.name, b.name));
}

/** A field of one node or connection, or a change to its properties. */
function useThing(store: StoreApi<EditorState>, entity: "node" | "edge", id: string) {
  const find = (graph: Graph) => (entity === "node" ? graph.nodes.get(id) : graph.edges.get(id));
  const thing = useStore(store, (state) => find(state.graph));
  const graph = useStore(store, (state) => state.graph);
  const op = entity === "node" ? "updateNode" : "updateEdge";

  function change(summary: string, part: { set?: object; properties?: PropertyPatch }, visit?: object): string | null {
    const { graph, edit } = store.getState();
    if (!find(graph)) return "It has been deleted.";
    return edit(summary, [{ op, id, ...part }], visit)?.message ?? null;
  }

  /** What typed text for the name, type or description comes to. */
  const field = (key: "name" | "type" | "description", summary: string) => (typed: string): Parsed => {
    // Stray spaces would make a type that looks like none, or like a twin of another.
    const text = key === "type" ? typed.trim() : typed;
    const checked = operationSchema.safeParse({ op, id, set: { [key]: text } });
    if (!checked.success) return { error: checked.error.issues[0]?.message ?? "That cannot be saved." };
    return { save: (visit) => change(summary, { set: { [key]: text } }, visit) };
  };

  return { thing, graph, change, field };
}

/** Deletes what is selected, which is what the panel shows. */
function DeleteButton() {
  const commands = useCommands();
  return (
    <Button variant="outline" className="text-destructive-text" onClick={commands.deleteSelected}>
      <Trash2 aria-hidden="true" />
      Delete
    </Button>
  );
}

/** What can be done with the selected nodes. */
function NodeActions() {
  const { layer } = useEditor();
  const commands = useCommands();
  return (
    <>
      <Button variant="outline" onClick={commands.duplicate}>
        <Copy aria-hidden="true" />
        Duplicate
      </Button>
      <Button variant="outline" onClick={commands.startMoving}>
        <FolderInput aria-hidden="true" />
        Move into…
      </Button>
      {layer !== null && (
        <Button variant="outline" onClick={commands.moveOut}>
          <CornerLeftUp aria-hidden="true" />
          Move out
        </Button>
      )}
    </>
  );
}

function NodeDetails({ store, id }: { store: StoreApi<EditorState>; id: string }) {
  const { thing, graph, change, field } = useThing(store, "node", id);
  const { layer, ui } = useEditor();
  const commands = useCommands();
  // The open node's own card, which is for outside like the rest.
  const lookedAt = useStore(ui, (state) => state.looking === id);
  const node = thing as GraphNode | undefined;
  if (!node) return null;
  const name = nameOf(node);
  let inside = 0;
  for (const other of graph.nodes.values()) if (other.parentId === id) inside += 1;
  return (
    <>
      <NameField value={node.name} what={`The name of ${name}`} parse={field("name", `Rename ${name}`)} />
      <TypeField
        value={node.type}
        what={`The type of ${name}`}
        parse={field("type", `Change the type of ${name}`)}
        types={sorted([...graph.nodes.values()].map(({ type }) => type))}
      />
      <DescriptionField
        value={node.description}
        what={`The description of ${name}`}
        parse={field("description", `Describe ${name}`)}
      />
      <DescriptionSwitch store={store} ids={[id]} />
      <PropertyList
        of={name}
        properties={node.properties}
        suggestions={suggestionsFor(graph.nodes.values(), node)}
        change={(summary, properties, visit) => change(summary, { properties }, visit)}
      />
      {/* Below the fields, so that going into the panel still starts at the name. */}
      {(id !== layer || lookedAt) && (
        <div className="flex flex-wrap gap-2">
          {id !== layer && (
            <Button variant="outline" onClick={() => commands.openNode(id)}>
              <SquareArrowOutDownRight aria-hidden="true" />
              {inside > 0 ? `Open · ${inside} inside` : "Open"}
            </Button>
          )}
          {(node.parentId !== layer || lookedAt) && (
            <Button variant="outline" onClick={() => commands.showWhere(id)}>
              <Locate aria-hidden="true" />
              Show where it is
            </Button>
          )}
          <Button variant="outline" onClick={() => commands.startConnecting(id)}>
            <Spline aria-hidden="true" />
            Connect to…
          </Button>
          {/* What is outside is not moved, copied or deleted from here. */}
          {node.parentId === layer && id !== layer && (
            <>
              <NodeActions />
              <DeleteButton />
            </>
          )}
        </div>
      )}
      <Connections graph={graph} node={node} />
      <FromInside store={store} id={id} />
    </>
  );
}

/** What a connection or a line joins, to be read first and gone to. One end may be missing, as a "more" card is. */
function Ends({ ends: [source, target] }: { ends: readonly [GraphNode | undefined, GraphNode | undefined] }) {
  return (
    <section data-ends className="flex flex-col gap-1">
      <Heading>Ends</Heading>
      <div>
        {source && <End node={source} icon={ArrowLeft} label={`From: ${nameOf(source)}`} before="From" />}
        {target && <End node={target} icon={ArrowRight} label={`To: ${nameOf(target)}`} before="To" />}
      </div>
    </section>
  );
}

function EdgeDetails({ store, id }: { store: StoreApi<EditorState>; id: string }) {
  const { thing, graph, change, field } = useThing(store, "edge", id);
  const commands = useCommands();
  const edge = thing as GraphEdge | undefined;
  const source = edge && graph.nodes.get(edge.sourceId);
  const target = edge && graph.nodes.get(edge.targetId);
  if (!edge || !source || !target) return null;
  const name = `the connection from ${nameOf(source)} to ${nameOf(target)}`;
  return (
    <>
      <Ends ends={[source, target]} />
      <NameField value={edge.name} what={`The name of ${name}`} parse={field("name", `Name ${name}`)} />
      <TypeField
        value={edge.type}
        what={`The type of ${name}`}
        parse={field("type", `Change the type of ${name}`)}
        types={sorted([...graph.edges.values()].map(({ type }) => type))}
      />
      <LookFields store={store} ids={[id]} />
      <PropertyList
        of={name}
        properties={edge.properties}
        suggestions={suggestionsFor(graph.edges.values(), edge)}
        change={(summary, properties, visit) => change(summary, { properties }, visit)}
      />
      <div className="flex flex-wrap gap-2">
        {/* One from a node to itself has no ends to swap. */}
        {source !== target && (
          <Button variant="outline" onClick={() => commands.swapEnds(id)}>
            <ArrowLeftRight aria-hidden="true" />
            Swap ends
          </Button>
        )}
        <DeleteButton />
      </div>
    </>
  );
}

function ModelDetails({ store }: { store: StoreApi<EditorState> }) {
  const name = useStore(store, (state) => state.graph.name);
  const description = useStore(store, (state) => state.graph.description);
  const field = (key: "name" | "description", summary: string) => (text: string): Parsed => {
    const checked = modelSchema.partial().safeParse({ [key]: text });
    if (!checked.success) return { error: checked.error.issues[0]?.message ?? "That cannot be saved." };
    return {
      save: (visit) =>
        store.getState().edit(summary, [{ op: "updateModel", set: { [key]: text } }], visit)?.message ?? null,
    };
  };
  return (
    <>
      <NameField value={name} what="The model's name" parse={field("name", "Rename the model")} />
      <DescriptionField
        value={description}
        what="The model's description"
        parse={field("description", "Describe the model")}
      />
    </>
  );
}

/** The line of the layer that the selected connections are just what stands behind, if they are. */
function selectedLine(graph: Graph, picked: Selection, layer: LayerId, types: ReadonlySet<string>) {
  if (picked.nodes.size > 0) return undefined;
  const view = viewOf(graph, layer, types);
  const line = view.lines.find(
    ({ edges }) => edges.length === picked.edges.size && edges.every(({ id }) => picked.edges.has(id)),
  );
  return line && { line, more: view.more };
}

/** "Router to Printer": what the panel calls one connection, or a line that is selected. */
function calledByEnds(graph: Graph, picked: Selection, layer: LayerId, types: ReadonlySet<string>): string | undefined {
  const [only] = picked.nodes.size === 0 && picked.edges.size === 1 ? picked.edges : [];
  const edge = only === undefined ? undefined : graph.edges.get(only);
  const found = edge ? { ids: [edge.sourceId, edge.targetId], more: [] } : undefined;
  const selected = found ? undefined : selectedLine(graph, picked, layer, types);
  const { ids, more } = found ?? {
    ids: selected ? [selected.line.sourceId, selected.line.targetId] : [],
    more: selected?.more ?? [],
  };
  const [source, target] = ids.map((id) => {
    const node = graph.nodes.get(id);
    return node ? nameOf(node) : `${more.find((card) => card.id === id)?.nodes.length} more`;
  });
  return source === undefined ? undefined : `${source} to ${target}`;
}

function Several({ store }: { store: StoreApi<EditorState> }) {
  const nodes = useStore(store, (state) => state.selection.nodes.size);
  const picked = useStore(store, (state) => state.selection.edges);
  const edges = picked.size;
  const { layer, hidden } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const selection = useStore(store, (state) => state.selection);
  const types = useStore(hidden, (state) => state.types);
  const found = selectedLine(graph, selection, layer, types);
  const line = found && lineWords(graph, found.line, found.more).whole;
  const parts = [...(nodes > 0 ? [count(nodes, "node")] : []), ...(edges > 0 ? [count(edges, "connection")] : [])];
  return (
    <>
      {found && <Ends ends={[graph.nodes.get(found.line.sourceId), graph.nodes.get(found.line.targetId)]} />}
      {line ? (
        <p className="text-sm wrap-anywhere">
          {line.main}
          {line.ends && <span className="block text-xs text-muted-foreground">{line.ends}</span>}
        </p>
      ) : (
        <p className="text-sm">{parts.join(" and ")}</p>
      )}
      {nodes === 0 && (
        <>
          <LookFields store={store} ids={[...picked]} />
          <Selected store={store} />
        </>
      )}
      {nodes > 0 && <DescriptionSwitch store={store} ids={[...selection.nodes]} />}
      <div className="flex flex-wrap gap-2">
        {nodes > 0 && <NodeActions />}
        <DeleteButton />
      </div>
    </>
  );
}

/** What the panel says about one thing, which may go while it is being typed in. */
function Content({ about, children }: { about: string; children: ReactNode }) {
  const { ui } = useEditor();
  const restored = useStore(ui, (state) => state.restored);
  // Looked at, and not edited, while an arrangement is previewed.
  const previewing = useStore(ui, (state) => state.arranging !== null);
  const ref = useRef<HTMLDivElement>(null);
  useKeptKeys(ref);
  useKeptRow(ref);
  // The panel keeps its scroll from what it showed before, which would hide the top of this. It takes the scroll
  // that was noted of this: on coming back to a step, or from under the chat.
  useLayoutEffect(() => {
    const { scrolled } = ui.getState();
    const top = scrolled?.about === about ? scrolled.top : 0;
    if (scrolled?.about !== about) ui.setState({ scrolled: { about, top } });
    ref.current?.closest('[data-slot="side-panel-body"]')?.scrollTo?.(0, top);
  }, [ui, about, restored]);
  // Whether the first of the clicks in hand was on this. If not, it brought this here, as by a row of what was shown
  // before, and the second is not meant for whatever has come under the pointer.
  const clicked = useRef(false);
  const stray = (event: MouseEvent) => event.detail > 1 && !clicked.current;
  return (
    <div
      ref={ref}
      inert={previewing}
      // Faded, as what cannot be used is: see arrange.css.
      data-off={previewing || undefined}
      onMouseDownCapture={(event) => {
        if (event.detail === 1) clicked.current = true;
        else if (stray(event)) {
          // Not for the children either: a menu opens as soon as it is pressed.
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onClickCapture={(event) => {
        if (stray(event)) event.stopPropagation();
      }}
      className="flex flex-col gap-4"
    >
      {children}
    </div>
  );
}

/**
 * Whether the panel of a phone has only just come back from being put away for a preview. What ended the preview was
 * pressed where the panel now is, so a second tap of it would press whatever of the panel is there. The count of clicks
 * does not tell such a tap: not every browser counts two taps together, and one may add them to an earlier one.
 */
function useJustReturned(previewing: boolean): boolean {
  const [was, setWas] = useState(previewing);
  const [just, setJust] = useState(false);
  // While drawing, so that the panel is never there to be pressed without it.
  if (was !== previewing) {
    setWas(previewing);
    setJust(!previewing && isPhone());
  }
  useEffect(() => {
    if (!just) return;
    const timer = setTimeout(() => setJust(false), BETWEEN_TAPS);
    return () => clearTimeout(timer);
  }, [just]);
  return just;
}

export function PropertiesPanel({ store }: { store: StoreApi<EditorState> }) {
  const { ui, layer, hidden } = useEditor();
  const flow = useReactFlow();
  const commands = useCommands();
  const selection = useStore(store, (state) => state.selection);
  const details = useStore(ui, (state) => state.details);
  const listing = useStore(ui, (state) => state.listing);
  const types = useStore(hidden, (state) => state.types);
  // How much there is to list: the nodes behind the "more" card, or the open node's own connections. Undefined once
  // there is none left. A number, so that the panel is not drawn again for every change to the model.
  const behind = useStore(store, (state) => {
    if (!listing) return 0;
    const view = viewOf(state.graph, layer, types);
    if (listing === "own") return view.own.length || undefined;
    return view.more.find(({ id }) => id === listing)?.nodes.length;
  });
  // What was looked at, for as long as it has a card for outside.
  const looking = useStore(ui, (state) => state.looking);
  const looked = useStore(store, (state) =>
    looking !== null && viewOf(state.graph, layer, types).standIns.some(({ id }) => id === looking) ? looking : null,
  );
  const lost = behind === undefined || looked !== looking;
  const subject = subjectOf(selection, behind === undefined ? null : listing, looked, details, layer);
  const nothingSelected = selection.nodes.size + selection.edges.size === 0;
  const entering = useStore(ui, (state) => state.entering);
  const arrived = useStore(ui, (state) => state.arrived);
  const made = useStore(ui, (state) => state.made);
  const chat = useChatSettings();
  const tab = useStore(ui, (state) => state.tab);
  const chatting = chat !== null && tab === "chat";
  // On a phone the panel and the bar of a preview are both at the bottom. It is made unseen rather than closed, so that
  // its scroll and its side are as they were afterwards.
  const previewing = useStore(ui, (state) => state.arranging !== null);
  const putAway = previewing && "max-sm:invisible";
  // Over the whole panel as it comes back, taking the presses and doing nothing with them.
  // Nor taking the keyboard from where ending the preview put it.
  const shield = useJustReturned(previewing) && (
    <div data-panel-shield="" className="absolute inset-0 z-20" onMouseDown={(event) => event.preventDefault()} />
  );
  const open = usePanelOpen(chatting || subject !== null, chatting || entering || arrived);
  const room = useKeyboardRoom(open && chatting);
  const kind = subject?.kind;
  const id = subject && "id" in subject ? subject.id : undefined;
  const node = subject?.kind === "node" ? subject.id : undefined;
  // The card on the canvas that the panel is about.
  const shownCard = subject?.kind === "more" ? subject.id : node;

  // What was listed or looked at takes the panel with it, and what had the keyboard there or led there, such as the
  // note.
  useLayoutEffect(() => {
    if (!lost || document.activeElement !== document.body) return;
    document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
  }, [lost]);

  // Asked for with nothing selected, neither the model's own details nor a list or a look comes back after something
  // else has been, and what has gone does not come back with it.
  useEffect(() => {
    const covered = selection.nodes.size + selection.edges.size > 0;
    // Only what was seen here is cleared: what has been put there since, as on coming to a layer, is not it.
    const now = ui.getState();
    if (covered && details) ui.setState({ details: false });
    if (listing && (covered || behind === undefined) && now.listing === listing) ui.setState({ listing: null });
    if (looking && (covered || looked !== looking) && now.looking === looking) ui.setState({ looking: null });
  }, [ui, details, listing, behind, looking, looked, selection]);

  useEffect(() => {
    if (!open || !entering) return;
    const body = '[data-slot="side-panel-body"]';
    const controls = ":is(textarea, input, button, a)";
    // With a chat the tabs come first, and it is what they lead to that is gone into.
    // Past the ends, which stand above the name, to the first field.
    const first = `${controls}:not([data-ends] *)`;
    const field =
      document.querySelector<HTMLElement>(`${body} [data-details] ${first}`) ??
      document.querySelector<HTMLElement>(`${body} ${first}`);
    field?.focus({ preventScroll: true });
    // A connection has no name field on the canvas: this is it, so it is taken whole, to be typed over.
    if (kind === "edge" && field instanceof HTMLTextAreaElement) field.select();
    ui.setState({ entering: false });
  }, [ui, open, entering, kind]);

  // Said once: what is asked for later waits as usual.
  useEffect(() => {
    if (arrived) ui.setState({ arrived: false });
  }, [ui, arrived]);

  useEffect(() => {
    if (!open || made === null) return;
    // Once the canvas has taken its new size.
    const frame = requestAnimationFrame(() => {
      const { lines } = viewOf(store.getState().graph, layer, types);
      const line = lines.find(({ edges }) => edges.some((edge) => edge.id === made));
      // So that where it went is seen.
      if (line) revealBoth(flow, [line.sourceId, line.targetId]);
      ui.setState({ made: null });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, made, store, ui, layer, types, flow]);

  useLayoutEffect(() => {
    // Not on coming back to a step, whose own view is kept.
    if (!open || shownCard === undefined || ui.getState().asLeft) return;
    // Once the canvas has taken its new size.
    const frame = requestAnimationFrame(() => reveal(flow, shownCard));
    return () => cancelAnimationFrame(frame);
  }, [open, shownCard, ui, flow]);

  // A line that was picked, on its own.
  const picked = selection.nodes.size === 0 ? selection.edges : undefined;
  useLayoutEffect(() => {
    // Not on coming back to a step, nor for a connection just made, which is seen to above.
    if (!open || !picked?.size || ui.getState().asLeft || ui.getState().made !== null) return;
    // Once the canvas has taken its new size.
    const frame = requestAnimationFrame(() => {
      const { lines } = viewOf(store.getState().graph, layer, types);
      const found = lines.filter(({ edges }) => edges.some((edge) => picked.has(edge.id)));
      if (found.length === 1) revealLine(flow, found[0]!.id);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, picked, store, ui, layer, types, flow]);

  // Once the panel is put away, what it showed starts from the top again.
  const about = subject ? (id ?? subject.kind) : undefined;
  useEffect(() => {
    if (about === undefined && !ui.getState().asLeft) ui.setState({ scrolled: null });
  }, [ui, about]);

  function onScroll(event: UIEvent) {
    const body = event.target as Element;
    // Under the chat there is nothing to scroll, and what was noted of the details stays.
    if (chatting || about === undefined || !body.matches('[data-slot="side-panel-body"]')) return;
    ui.setState({ scrolled: { about, top: body.scrollTop } });
  }

  /** Leaves the panel for what it is about on the canvas. */
  function back(): void {
    if (subject?.kind === "edge") {
      // The line that draws it, which may stand for others too.
      const { lines } = viewOf(store.getState().graph, layer, types);
      const line = lines.find(({ edges }) => edges.some((edge) => edge.id === subject.id));
      document.querySelector<HTMLElement>(`.react-flow__edge[data-id="${line?.id}"]`)?.focus({ preventScroll: true });
    } else if (subject?.kind === "own") {
      document.querySelector<HTMLElement>("[data-own-note]")?.focus({ preventScroll: true });
    } else focusNode(shownCard ?? selection.nodes.values().next().value);
  }

  function close(): void {
    // Letting go of what is selected is something else than looking at an arrangement of it, which ends.
    if (!nothingSelected) commands.cancelArranging();
    back();
    if (chatting) ui.setState({ tab: "details" });
    if (nothingSelected) ui.setState({ details: false, listing: null, looking: null });
    else store.getState().select({ nodes: new Set(), edges: new Set() });
  }

  function onKeyDown(event: KeyboardEvent) {
    const target = event.target as Element;
    if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(target)) return;
    // It is the composition's that is being typed, which it ends.
    if (event.nativeEvent.isComposing) return;
    // The first Escape closes an open list.
    if (target.getAttribute("aria-expanded") === "true") return;
    event.preventDefault();
    // Except what is typed in the chat, which is the chat's.
    if (ui.getState().arranging && !target.matches("input, textarea")) return commands.cancelArranging();
    if (nothingSelected) return close();
    back();
  }

  /** The other side of the panel. With nothing selected, the details are the model's or the open node's. */
  function pick(value: string): void {
    if (value === "chat") return void ui.setState({ tab: "chat" });
    const empty = nothingSelected && looking === null;
    // During a preview nothing comes to the panel, so with nothing to show it closes, and the keyboard goes to the
    // canvas, as it would else go nowhere.
    const previewing = ui.getState().arranging !== null;
    ui.setState({ tab: "details", ...(empty && !previewing && { details: true }) });
    if (empty && previewing && !details) document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
  }

  const ends = useStore(store, (state) =>
    subject?.kind === "edge" || subject?.kind === "several" ? calledByEnds(state.graph, selection, layer, types) : undefined,
  );
  const title = ends ?? (!subject ? "" : subject.kind === "more" ? `${behind} more` : TITLES[subject.kind]);
  // Two long names are cut short, so that the ends below them stay in view on a phone.
  const cut = ends !== undefined;
  /* Fields belong to one thing: another gets its own, and what was typed goes where it was typed. */
  const content = subject && (
    <Content key={about} about={about!}>
      {subject.kind === "node" && <NodeDetails store={store} id={subject.id} />}
      {subject.kind === "edge" && <EdgeDetails store={store} id={subject.id} />}
      {subject.kind === "several" && <Several store={store} />}
      {subject.kind === "model" && <ModelDetails store={store} />}
      {subject.kind === "more" && <More store={store} id={subject.id} />}
      {subject.kind === "own" && <Own store={store} />}
    </Content>
  );

  if (!chatting && !subject) return null;

  // Without a chat the panel is as it always was.
  if (!chat) {
    return (
      <SidePanel
        open={open}
        title={title}
        onClose={close}
        onKeyDown={onKeyDown}
        onScrollCapture={onScroll}
        data-no-letters
        className={cn("strata-panel max-sm:max-h-[45dvh]", cut && "[&>div:first-child>h2]:line-clamp-2", putAway)}
      >
        {content}
        {shield}
      </SidePanel>
    );
  }

  return (
    <Tabs className="contents" value={chatting ? "chat" : "details"} onValueChange={pick}>
      <SidePanel
        open={open}
        // Said to a screen reader as the panel's name. What is seen at the top of it are the tabs.
        title={chatting ? "Chat" : title}
        onClose={close}
        onKeyDown={onKeyDown}
        onScrollCapture={onScroll}
        data-no-letters
        style={room}
        className={cn(
          "strata-panel relative",
          // The header holds only the close button now, which stands beside the tabs.
          "[&>div:first-child]:absolute [&>div:first-child]:top-0 [&>div:first-child]:right-0 [&>div:first-child]:z-10 [&>div:first-child]:size-12 [&>div:first-child]:p-0",
          "[&>div:first-child>div]:top-4 pointer-coarse:[&>div:first-child>div]:top-2.5 [&>div:first-child>div]:right-4 [&>div:first-child>h2]:sr-only",
          "[&>[data-slot=side-panel-body]]:p-0",
          chatting
            ? cn(
                "max-sm:h-[60dvh] max-sm:max-h-[60dvh] [&>[data-slot=side-panel-body]]:flex [&>[data-slot=side-panel-body]]:flex-col [&>[data-slot=side-panel-body]]:overflow-hidden",
                // Taller while a proposal is open, as there is then its card to read and to press beside the answer.
                "max-sm:has-data-[proposal]:h-[75dvh] max-sm:has-data-[proposal]:max-h-[75dvh]",
              )
            : "max-sm:max-h-[45dvh]",
          putAway,
        )}
      >
        <TabsList aria-label="Panel" className="sticky top-0 z-[5] min-h-12 shrink-0 items-end bg-card px-2">
          <Tab value="details">Details</Tab>
          <Tab value="chat">Chat</Tab>
        </TabsList>
        <TabsPanel value="details" tabIndex={-1} data-details className="px-4 pt-3 pb-4">
          {/* The panel is named after it already. */}
          <div aria-hidden="true" className={cn("mb-4 text-lg font-semibold tracking-tight wrap-anywhere", cut && "line-clamp-2")}>
            {title}
          </div>
          {content}
        </TabsPanel>
        <TabsPanel value="chat" tabIndex={-1} className="flex min-h-0 flex-1 flex-col pt-0">
          <ChatTab />
        </TabsPanel>
        {shield}
      </SidePanel>
    </Tabs>
  );
}
