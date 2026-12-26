// What is selected, to read and edit: a node, a connection, a number of things, or the model itself.
import { Button, cn, SidePanel, Tab, Tabs, TabsList, TabsPanel } from "@rudehn/ui";
import { connectionsFromInside, modelSchema, operationSchema } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, LayerId, MoreId, PropertyPatch } from "@strata/core";
import { useReactFlow } from "@xyflow/react";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Copy, CornerLeftUp, FolderInput, Locate, RefreshCw, Spline, SquareArrowOutDownRight, Trash2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, UIEvent } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { compareNames } from "../../lib/order.ts";
import { nameOf } from "../actions.ts";
import { useCommands } from "../canvas/commands.ts";
import { useChatSettings } from "../chatSettings.ts";
import { connectionCalled, lineWords } from "../canvas/lineWords.ts";
import { focusNode, useKeptKeys, useKeptRow } from "../canvas/focus.ts";
import { useEditor } from "../canvas/ui.ts";
import { viewOf, wayTo, whereIs } from "../layer.ts";
import type { EditorState, Selection } from "../store.ts";
import { DescriptionField, NameField, TypeField } from "./fields.tsx";
import { LookFields } from "./LookFields.tsx";
import { PropertyList } from "./PropertyList.tsx";
import type { Suggestion } from "./PropertyList.tsx";
import type { PropertyKind } from "./PropertyValueInput.tsx";
import type { Parsed } from "./useDraft.ts";
import { ChatTab } from "./ChatTab.tsx";
import { useKeyboardRoom } from "./useKeyboardRoom.ts";
import { reveal, revealAll, usePanelOpen } from "./usePanelPlacement.ts";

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

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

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

interface GoProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  /** The one of a list that was gone to. */
  current?: boolean;
  children: ReactNode;
}

/** A row that leads to what it names. */
function Go({ icon: Icon, label, onClick, current, children }: GoProps) {
  return (
    <button
      type="button"
      data-row
      aria-label={label}
      aria-current={current || undefined}
      onClick={onClick}
      className="aria-current:bg-accent aria-current:text-accent-foreground -mx-2 flex min-h-9 scroll-my-1 w-[calc(100%+1rem)] cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-secondary-hover focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-col wrap-anywhere">{children}</span>
    </button>
  );
}

/** What a connection is called, under its ends: on one line, and in full when pointed at. */
function Called({ text }: { text: string }) {
  return (
    <span title={text} className="truncate text-xs text-muted-foreground">
      {text}
    </span>
  );
}

interface EndProps {
  node: GraphNode;
  label: string;
  icon: LucideIcon;
  /** Small text above the node's name, and below it. */
  before?: string;
  after?: string;
  /** The type of the connection it is listed for, which going there is to show. */
  type?: string;
}

/** A node at the other end of a connection, which choosing selects and brings into view. */
function End({ node, label, icon, before, after, type }: EndProps) {
  const { store, layer, hidden } = useEditor();
  const commands = useCommands();
  // Where the other end is, if that is not the layer on screen.
  const elsewhere = useStore(store, (state) => (node.parentId === layer ? undefined : whereIs(state.graph, node)));
  return (
    // The label is "To Ledger: writes", and where it is comes between.
    <Go
      icon={icon}
      label={elsewhere ? label.replace(nameOf(node), `${nameOf(node)}, ${elsewhere}`) : label}
      onClick={() => {
        if (type !== undefined) hidden.getState().show(type);
        commands.showNode(node.id);
      }}
    >
      {/* The spaces keep the words apart for whoever reads the text rather than sees it. */}
      {before && <span className="text-xs text-muted-foreground">{before} </span>}
      <span>{nameOf(node)} </span>
      {elsewhere && <span className="text-xs text-muted-foreground">{elsewhere} </span>}
      {after && <Called text={after} />}
    </Go>
  );
}

function Heading({ children }: { children: string }) {
  return <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;
}

function Connections({ graph, node }: { graph: Graph; node: GraphNode }) {
  const connections = [...graph.edges.values()]
    .filter(({ sourceId, targetId }) => sourceId === node.id || targetId === node.id)
    .flatMap((edge) => {
      const out = edge.sourceId === node.id;
      const other = graph.nodes.get(out ? edge.targetId : edge.sourceId);
      return other ? [{ edge, other, out, self: edge.sourceId === edge.targetId }] : [];
    })
    // Incoming first, then by the other end and the connection's name.
    .sort(
      (a, b) =>
        Number(a.out) - Number(b.out) ||
        compareNames(nameOf(a.other), nameOf(b.other)) ||
        compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
    );
  if (connections.length === 0) return null;
  return (
    <section className="mt-2 flex flex-col gap-1">
      <Heading>Connections</Heading>
      <ul aria-label="Connections">
        {connections.map(({ edge, other, out, self }) => {
          const direction = self ? "To itself" : out ? "To" : "From";
          const to = self ? direction : `${direction} ${nameOf(other)}`;
          const called = connectionCalled(edge);
          return (
            <li key={edge.id}>
              <End
                node={other}
                icon={self ? RefreshCw : out ? ArrowRight : ArrowLeft}
                label={called ? `${to}: ${called}` : to}
                after={called}
                type={edge.type}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface ConnectionRowProps {
  edge: GraphEdge;
  source: GraphNode;
  target: GraphNode;
  icon: LucideIcon;
  /** Where one of the ends is, such as "in Rack", if that is to be said. */
  where?: { id: string; text: string };
  current?: boolean;
  /** Whether the row is of a selected line, from which the connection is gone on to where it is drawn alone. */
  on?: boolean;
}

/** A connection, named by both its ends, which choosing goes to. */
function ConnectionRow({ edge, source, target, icon, where, current, on }: ConnectionRowProps) {
  const commands = useCommands();
  const end = (node: GraphNode, after = "") =>
    where?.id === node.id ? `${nameOf(node)}, ${where.text}${after}` : nameOf(node);
  const ends = `From ${end(source, ",")} to ${end(target)}`;
  const called = connectionCalled(edge);
  return (
    <Go
      icon={icon}
      label={called ? `${ends}: ${called}` : ends}
      current={current}
      onClick={() => (on ? commands.goToEdge : commands.showEdge)(edge.id)}
    >
      <span>
        {nameOf(source)} to {nameOf(target)}{" "}
      </span>
      {where && <span className="text-xs text-muted-foreground">{where.text} </span>}
      {called && <Called text={called} />}
    </Go>
  );
}

/** How many connections of a long list are shown before all are asked for. */
const LISTED = 50;

/** A list of connections that may be very long, of which the first are shown until all are asked for. */
function LongList({ label, rows }: { label: string; rows: readonly { key: string; row: ReactNode }[] }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);

  function showAll(): void {
    // The button goes, so the keyboard goes on to the first of what it brought.
    flushSync(() => setAll(true));
    list.current?.querySelectorAll("button")[LISTED]?.focus();
  }

  return (
    <>
      <ul ref={list} aria-label={label}>
        {(all ? rows : rows.slice(0, LISTED)).map(({ key, row }) => (
          <li key={key}>{row}</li>
        ))}
      </ul>
      {!all && rows.length > LISTED && (
        <Button variant="outline" className="self-start" data-row onClick={showAll}>
          Show all {rows.length}
        </Button>
      )}
    </>
  );
}

/** The connections drawn on a node's card that are not its own but belong to something inside it. */
function FromInside({ store, id }: { store: StoreApi<EditorState>; id: string }) {
  const nodes = useStore(store, (state) => state.graph.nodes);
  const edges = useStore(store, (state) => state.graph.edges);
  const found = useMemo(
    () =>
      connectionsFromInside({ nodes, edges }, id)
        .map(({ edge, insideId, outsideId }) => {
          const inside = nodes.get(insideId)!;
          const outside = nodes.get(outsideId)!;
          return { edge, inside, outside, out: edge.sourceId === insideId };
        })
        // Incoming first, as in the node's own, then by the end inside, the other, and the connection's name.
        .sort(
          (a, b) =>
            Number(a.out) - Number(b.out) ||
            compareNames(nameOf(a.inside), nameOf(b.inside)) ||
            compareNames(nameOf(a.outside), nameOf(b.outside)) ||
            compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
        ),
    [nodes, edges, id],
  );
  if (found.length === 0) return null;
  const way = wayTo({ nodes }, id);

  return (
    <section className="mt-2 flex flex-col gap-1">
      <Heading>From inside</Heading>
      <LongList
        label="From inside"
        rows={found.map(({ edge, inside, outside, out }) => {
          const below = way(inside.parentId);
          return {
            key: edge.id,
            row: (
              <ConnectionRow
                edge={edge}
                source={out ? inside : outside}
                target={out ? outside : inside}
                icon={out ? ArrowRight : ArrowLeft}
                where={below ? { id: inside.id, text: `in ${below}` } : undefined}
              />
            ),
          };
        })}
      />
    </section>
  );
}

/**
 * Connections that lead out of or into a set of nodes, as rows: those leading in first, then by the node outside the
 * set, the other one, and the connection's name.
 */
function rowsFrom(graph: Graph, edges: readonly GraphEdge[], of: ReadonlySet<string>) {
  return edges
    .map((edge) => {
      const out = of.has(edge.sourceId);
      const source = graph.nodes.get(edge.sourceId)!;
      const target = graph.nodes.get(edge.targetId)!;
      return { edge, source, target, out, near: out ? source : target, far: out ? target : source };
    })
    .sort(
      (a, b) =>
        Number(a.out) - Number(b.out) ||
        compareNames(nameOf(a.near), nameOf(b.near)) ||
        compareNames(nameOf(a.far), nameOf(b.far)) ||
        compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
    )
    .map(({ edge, source, target, out }) => ({
      key: edge.id,
      row: <ConnectionRow edge={edge} source={source} target={target} icon={out ? ArrowRight : ArrowLeft} />,
    }));
}

/** What a "more" card stands for: the connections drawn to it, each of which can be gone to. */
function More({ store, id }: { store: StoreApi<EditorState>; id: MoreId }) {
  const graph = useStore(store, (state) => state.graph);
  const { layer, hidden } = useEditor();
  const types = useStore(hidden, (state) => state.types);
  const view = viewOf(graph, layer, types);
  const card = view.more.find((each) => each.id === id);
  if (!card) return null;
  const behind = new Set(card.nodes.map((node) => node.id));
  const edges = view.lines.filter((line) => line.sourceId === id || line.targetId === id).flatMap((line) => line.edges);
  // Which end of each is behind the card: it may be deep inside one of its nodes.
  const ends = new Set(
    view.lines.flatMap((line) => {
      if (line.sourceId === id) return line.edges.map((edge) => edge.sourceId);
      return line.targetId === id ? line.edges.map((edge) => edge.targetId) : [];
    }),
  );
  return (
    <>
      <p className="text-sm">
        {behind.size} nodes outside this layer, with {count(edges.length, "connection")} to what is in it.
      </p>
      <LongList label="Connections" rows={rowsFrom(graph, edges, ends)} />
    </>
  );
}

/** The open node's own connections to what is outside it, which belong to the layer above. */
function Own({ store }: { store: StoreApi<EditorState> }) {
  const graph = useStore(store, (state) => state.graph);
  const { layer, hidden } = useEditor();
  const types = useStore(hidden, (state) => state.types);
  const { own } = viewOf(graph, layer, types);
  const open = layer === null ? undefined : graph.nodes.get(layer);
  if (!open) return null;
  return (
    <>
      <p className="text-sm wrap-anywhere">Connections of {nameOf(open)} itself, which belong to the layer above.</p>
      <LongList label="Connections" rows={rowsFrom(graph, own, new Set([open.id]))} />
    </>
  );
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
      <NameField value={edge.name} what={`The name of ${name}`} parse={field("name", `Name ${name}`)} />
      <TypeField
        value={edge.type}
        what={`The type of ${name}`}
        parse={field("type", `Change the type of ${name}`)}
        types={sorted([...graph.edges.values()].map(({ type }) => type))}
      />
      <LookFields store={store} ids={[id]} />
      <section className="mt-2 flex flex-col gap-1">
        <Heading>Ends</Heading>
        <div>
          <End node={source} icon={ArrowLeft} label={`From: ${nameOf(source)}`} before="From" />
          <End node={target} icon={ArrowRight} label={`To: ${nameOf(target)}`} before="To" />
        </div>
      </section>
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

/** The selected connections, as when one line stands for several: each can be gone to. */
function Selected({ store }: { store: StoreApi<EditorState> }) {
  const graph = useStore(store, (state) => state.graph);
  const picked = useStore(store, (state) => state.selection.edges);
  const { ui } = useEditor();
  const sought = useStore(ui, (state) => (state.sought?.among === picked ? state.sought : null));
  const list = useRef<HTMLUListElement>(null);

  // In view among however many there are, with the keyboard if that is what led here.
  useEffect(() => {
    if (!sought) return;
    let frame = 0;
    // Once the panel is in place, and whatever was closing has given the focus back.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const row = list.current?.querySelector<HTMLElement>("[aria-current]");
        // The panel of a step come back to is scrolled as it was left.
        if (!ui.getState().asLeft) row?.scrollIntoView({ block: "nearest" });
        if (sought.focus) row?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [sought, ui]);

  return (
    <ul ref={list} aria-label="Selected connections">
      {[...graph.edges.values()]
        .filter(({ id }) => picked.has(id))
        .map((edge) => ({ edge, source: graph.nodes.get(edge.sourceId)!, target: graph.nodes.get(edge.targetId)! }))
        // By their names, as a list of many is read.
        .sort(
          (a, b) =>
            compareNames(nameOf(a.source), nameOf(b.source)) ||
            compareNames(nameOf(a.target), nameOf(b.target)) ||
            compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
        )
        .map(({ edge, source, target }) => (
          <li key={edge.id}>
            <ConnectionRow
              edge={edge}
              source={source}
              target={target}
              icon={source === target ? RefreshCw : ArrowRight}
              current={sought?.edge === edge.id}
              on
            />
          </li>
        ))}
    </ul>
  );
}

/** What the selected connections say as a line, if they are just what one line of the layer stands for. */
function useLineSelected(store: StoreApi<EditorState>) {
  const { layer, hidden } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const picked = useStore(store, (state) => state.selection);
  const types = useStore(hidden, (state) => state.types);
  if (picked.nodes.size > 0) return undefined;
  const view = viewOf(graph, layer, types);
  const line = view.lines.find(
    ({ edges }) => edges.length === picked.edges.size && edges.every(({ id }) => picked.edges.has(id)),
  );
  return line && lineWords(graph, line, view.more).whole;
}

function Several({ store }: { store: StoreApi<EditorState> }) {
  const nodes = useStore(store, (state) => state.selection.nodes.size);
  const picked = useStore(store, (state) => state.selection.edges);
  const edges = picked.size;
  const line = useLineSelected(store);
  const parts = [...(nodes > 0 ? [count(nodes, "node")] : []), ...(edges > 0 ? [count(edges, "connection")] : [])];
  return (
    <>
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
  return (
    <div ref={ref} className="flex flex-col gap-4">
      {children}
    </div>
  );
}

export function PropertiesPanel({ store }: { store: StoreApi<EditorState> }) {
  const { ui, layer, hidden } = useEditor();
  const flow = useReactFlow();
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
    const field =
      document.querySelector<HTMLElement>(`${body} [data-details] ${controls}`) ??
      document.querySelector<HTMLElement>(`${body} ${controls}`);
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
      // Zoomed out if need be, so that where it went is seen.
      if (line) revealAll(flow, [line.sourceId, line.targetId]);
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
    if (nothingSelected) return close();
    back();
  }

  /** The other side of the panel. With nothing selected, the details are the model's or the open node's. */
  function pick(value: string): void {
    if (value === "chat") ui.setState({ tab: "chat" });
    else ui.setState({ tab: "details", ...(nothingSelected && looking === null && { details: true }) });
  }

  const title = !subject ? "" : subject.kind === "more" ? `${behind} more` : TITLES[subject.kind];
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
        className="strata-panel max-sm:max-h-[45dvh]"
      >
        {content}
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
        )}
      >
        <TabsList aria-label="Panel" className="sticky top-0 z-[5] min-h-12 shrink-0 items-end bg-card px-2">
          <Tab value="details">Details</Tab>
          <Tab value="chat">Chat</Tab>
        </TabsList>
        <TabsPanel value="details" tabIndex={-1} data-details className="px-4 pt-3 pb-4">
          {/* The panel is named after it already. */}
          <div aria-hidden="true" className="mb-4 text-lg font-semibold tracking-tight wrap-anywhere">
            {title}
          </div>
          {content}
        </TabsPanel>
        <TabsPanel value="chat" tabIndex={-1} className="flex min-h-0 flex-1 flex-col pt-0">
          <ChatTab />
        </TabsPanel>
      </SidePanel>
    </Tabs>
  );
}
