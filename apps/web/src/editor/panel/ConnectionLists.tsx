// Lists of connections, and their ends, each row of which leads somewhere.
import { Button, cn } from "@rudehn/ui";
import { connectionsFromInside } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, LayerId, MoreId } from "@strata/core";
import { ArrowLeft, ArrowRight, Info, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { compareNames } from "../../lib/order.ts";
import { nameOf } from "../actions.ts";
import { useCommands } from "../canvas/commands.ts";
import { connectionCalled } from "../canvas/lineWords.ts";
import { broughtIntoView, useEditor } from "../canvas/ui.ts";
import { viewOf, wayTo, whereAbouts, whereIs, within } from "../layer.ts";
import type { EditorState } from "../store.ts";

export const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

interface GoProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  /** The one of a list that was gone to. */
  current?: boolean;
  className: string;
  children: ReactNode;
}

const ROW = "cursor-pointer rounded-md hover:bg-secondary-hover focus-visible:outline-2 focus-visible:outline-ring";

/** A row, or the part of one, that leads to what it names. */
function Go({ icon: Icon, label, onClick, current, className, children }: GoProps) {
  return (
    <button
      type="button"
      data-row
      aria-label={label}
      aria-current={current || undefined}
      onClick={onClick}
      className={cn(ROW, "flex min-h-9 scroll-my-1 items-start gap-2 px-2 py-2 text-left text-sm pointer-coarse:min-h-11", className)}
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
  /** Small text above the node's name. */
  before: string;
}

/** A node at one end of a connection or a line, which choosing selects and brings into view. */
export function End({ node, label, icon, before }: EndProps) {
  const { store, layer } = useEditor();
  const commands = useCommands();
  // Where the end is, if that is not the layer on screen.
  const elsewhere = useStore(store, (state) => (node.parentId === layer ? undefined : whereIs(state.graph, node)));
  return (
    <Go
      icon={icon}
      // The label is "To: Switch", and where it is follows.
      label={elsewhere ? `${label}, ${elsewhere}` : label}
      onClick={() => commands.showWhere(node.id)}
      className="-mx-2 w-[calc(100%+1rem)]"
    >
      {/* The spaces keep the words apart for whoever reads the text rather than sees it. */}
      <span className="text-xs text-muted-foreground">{before} </span>
      <span>{nameOf(node)} </span>
      {elsewhere && <span className="text-xs text-muted-foreground">{elsewhere} </span>}
    </Go>
  );
}

export function Heading({ children }: { children: string }) {
  return <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;
}

/** A connection as a list has it: which way it leads, where its row goes, and what it says of where its ends are. */
interface Listed {
  edge: GraphEdge;
  source: GraphNode;
  target: GraphNode;
  /** The end the row goes to: the one the list is not about. */
  to: GraphNode;
  /** Where ends are, such as "in Rack" or "at the top", by their ids. */
  at: Readonly<Record<string, string>>;
  icon: LucideIcon;
}

const arrow = ({ sourceId, targetId }: GraphEdge, leadsIn: boolean) =>
  sourceId === targetId ? RefreshCw : leadsIn ? ArrowLeft : ArrowRight;

/** "From Web to Server, in Rack": for a screen reader, which hears the ends together with where they are. */
function ends({ source, target, at }: Listed): string {
  // One from a node to itself says where that is once.
  const from = source !== target && at[source.id] ? `${nameOf(source)}, ${at[source.id]},` : nameOf(source);
  const to = at[target.id] ? `${nameOf(target)}, ${at[target.id]}` : nameOf(target);
  return `From ${from} to ${to}`;
}

interface RowProps {
  listed: Listed;
  /** What the row that goes to the node is called by a screen reader, short of the connection's own name. */
  label: string;
  /** The one of a list that was gone to. */
  current?: boolean;
  /** Whether the list is of a selected line, from which a connection is gone on to where it is drawn alone. */
  on?: boolean;
  /** The ends, as they are seen. */
  children: ReactNode;
}

/**
 * The row of every list of connections: it goes to the node at the other end, and has a second button that shows the
 * connection itself.
 */
function ConnectionRow({ listed, label, current, on, children }: RowProps) {
  const { hidden } = useEditor();
  const commands = useCommands();
  const { edge, to, icon } = listed;
  const called = connectionCalled(edge);
  const named = (text: string) => (called ? `${text}: ${called}` : text);
  return (
    <div className="-mx-2 flex items-start rounded-md has-[[aria-current]]:bg-accent has-[[aria-current]]:text-accent-foreground">
      <Go
        icon={icon}
        label={named(label)}
        current={current}
        onClick={() => {
          hidden.getState().show(edge.type);
          commands.showWhere(to.id);
        }}
        className="min-w-0 flex-1"
      >
        {children}
        {called && <Called text={called} />}
      </Go>
      <button
        type="button"
        // Passed over when a row that has gone leaves the keyboard to another.
        data-row="beside"
        aria-label={named(`Show the connection ${ends(listed).replace(/^From/, "from")}`)}
        title="Show this connection"
        onClick={() => (on ? commands.goToEdge : commands.showEdge)(edge.id)}
        className={cn(ROW, "flex size-9 shrink-0 scroll-my-1 items-center justify-center pointer-coarse:size-11")}
      >
        <Info aria-hidden="true" className="size-4 text-muted-foreground" />
      </button>
    </div>
  );
}

const Where = ({ children }: { children: ReactNode }) => (
  // Moved to the next line whole rather than broken, unless it is longer than a line.
  <span className="inline-block max-w-full text-xs text-muted-foreground">{children}</span>
);

/** A node's name, and where it is if that is said. */
const Placed = ({ node, at }: { node: GraphNode; at: string | undefined }) => (
  <>
    {nameOf(node)}
    {at && (
      <>
        <span className="text-xs text-muted-foreground">, </span>
        <Where>{at}</Where>
      </>
    )}
  </>
);

/** A connection in a list that is not of one node: both its ends are named, each with where it is if that is said. */
function PairRow({ listed, current, on }: { listed: Listed; current?: boolean; on?: boolean }) {
  const { source, target, at } = listed;
  return (
    <ConnectionRow listed={listed} label={ends(listed)} current={current} on={on}>
      {/* A line for each end, so that neither is broken between its name and where it is. */}
      <span>
        <Placed node={source} at={source === target ? undefined : at[source.id]} />{" "}
      </span>
      <span>
        to <Placed node={target} at={at[target.id]} />{" "}
      </span>
    </ConnectionRow>
  );
}

export function Connections({ graph, node }: { graph: Graph; node: GraphNode }) {
  const where = whereAbouts(graph);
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
          const at = where(other);
          const listed: Listed = {
            edge,
            source: out ? node : other,
            target: out ? other : node,
            to: other,
            at: { [other.id]: at },
            icon: arrow(edge, !out),
          };
          return (
            <li key={edge.id}>
              <ConnectionRow listed={listed} label={`${self ? direction : `${direction} ${nameOf(other)}`}, ${at}`}>
                <span>{nameOf(other)} </span>
                <Where>{at} </Where>
              </ConnectionRow>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How many connections of a long list are shown before all are asked for. */
const LISTED = 50;

interface LongListProps {
  /** What the list is of, by which it is noted that all of it was asked for, for Back to bring it so. */
  of: string;
  label: string;
  rows: readonly { key: string; row: ReactNode }[];
}

/** A list of connections that may be very long, of which the first are shown until all are asked for. */
function LongList({ of, label, rows }: LongListProps) {
  const { ui } = useEditor();
  const all = useStore(ui, (state) => state.full === of);
  const list = useRef<HTMLUListElement>(null);

  function showAll(): void {
    // The button goes, so the keyboard goes on to the first of what it brought.
    flushSync(() => ui.setState({ full: of }));
    list.current?.children[LISTED]?.querySelector("button")?.focus();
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
export function FromInside({ store, id }: { store: StoreApi<EditorState>; id: string }) {
  const nodes = useStore(store, (state) => state.graph.nodes);
  const edges = useStore(store, (state) => state.graph.edges);
  const found = useMemo(() => {
    const where = whereAbouts({ nodes });
    const below = wayTo({ nodes }, id);
    return (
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
        )
        .map(({ edge, inside, outside, out }): Listed => {
          // Of the end inside, only how far down it is from the node the list is of.
          const down = below(inside.parentId);
          return {
            edge,
            source: out ? inside : outside,
            target: out ? outside : inside,
            to: outside,
            at: { ...(down && { [inside.id]: `in ${down}` }), [outside.id]: where(outside) },
            icon: arrow(edge, !out),
          };
        })
    );
  }, [nodes, edges, id]);
  if (found.length === 0) return null;

  return (
    <section className="mt-2 flex flex-col gap-1">
      <Heading>From inside</Heading>
      <LongList of={id} label="From inside" rows={found.map((listed) => ({ key: listed.edge.id, row: <PairRow listed={listed} /> }))} />
    </section>
  );
}

/**
 * How the lists of a layer's lines see a connection. The row goes to the end outside the layer, or else, with both or
 * neither there, to the one it leads to.
 */
function acrossLayer(graph: Graph, layer: LayerId): (edge: GraphEdge) => Listed {
  const where = whereAbouts(graph);
  const below = wayTo(graph, layer);
  return (edge) => {
    const source = graph.nodes.get(edge.sourceId)!;
    const target = graph.nodes.get(edge.targetId)!;
    const leadsIn = !within(graph, layer, source) && within(graph, layer, target);
    const [to, near] = leadsIn ? [source, target] : [target, source];
    // Of the other end, only how far down in the layer it is.
    const down = near === to ? "" : below(near.parentId);
    return {
      edge,
      source,
      target,
      to,
      at: { ...(down && { [near.id]: `in ${down}` }), [to.id]: where(to) },
      icon: arrow(edge, leadsIn),
    };
  };
}

/** What a "more" card stands for: the connections drawn to it, each of which can be gone to. */
export function More({ store, id }: { store: StoreApi<EditorState>; id: MoreId }) {
  const graph = useStore(store, (state) => state.graph);
  const { layer, hidden } = useEditor();
  const types = useStore(hidden, (state) => state.types);
  const view = viewOf(graph, layer, types);
  const card = view.more.find((each) => each.id === id);
  if (!card) return null;
  const behind = new Set(card.nodes.map((node) => node.id));
  const listed = view.lines
    .filter((line) => line.sourceId === id || line.targetId === id)
    .flatMap((line) => line.edges)
    .map(acrossLayer(graph, layer));
  const near = (each: Listed) => nameOf(each.to === each.source ? each.target : each.source);
  // Those leading in first, then by the end in the layer, the other one, and the connection's name.
  listed.sort(
    (a, b) =>
      Number(a.icon !== ArrowLeft) - Number(b.icon !== ArrowLeft) ||
      compareNames(near(a), near(b)) ||
      compareNames(nameOf(a.to), nameOf(b.to)) ||
      compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
  );
  return (
    <>
      <p className="text-sm">
        {behind.size} nodes outside this layer, with {count(listed.length, "connection")} to what is in it.
      </p>
      <LongList of={id} label="Connections" rows={listed.map((each) => ({ key: each.edge.id, row: <PairRow listed={each} /> }))} />
    </>
  );
}

/** The open node's own connections to what is outside it, which belong to the layer above. */
export function Own({ store }: { store: StoreApi<EditorState> }) {
  const graph = useStore(store, (state) => state.graph);
  const { layer, hidden } = useEditor();
  const types = useStore(hidden, (state) => state.types);
  const { own } = viewOf(graph, layer, types);
  const open = layer === null ? undefined : graph.nodes.get(layer);
  if (!open) return null;
  const where = whereAbouts(graph);
  const listed = own
    .map((edge): Listed => {
      const out = edge.sourceId === open.id;
      const source = graph.nodes.get(edge.sourceId)!;
      const target = graph.nodes.get(edge.targetId)!;
      const to = out ? target : source;
      return { edge, source, target, to, at: { [to.id]: where(to) }, icon: arrow(edge, !out) };
    })
    // Incoming first, then by the other end and the connection's name.
    .sort(
      (a, b) =>
        Number(a.icon !== ArrowLeft) - Number(b.icon !== ArrowLeft) ||
        compareNames(nameOf(a.to), nameOf(b.to)) ||
        compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
    );
  return (
    <>
      <p className="text-sm wrap-anywhere">Connections of {nameOf(open)} itself, which belong to the layer above.</p>
      <LongList of="own" label="Connections" rows={listed.map((each) => ({ key: each.edge.id, row: <PairRow listed={each} /> }))} />
    </>
  );
}

/** The selected connections, as when one line stands for several: each can be gone to. */
export function Selected({ store }: { store: StoreApi<EditorState> }) {
  const graph = useStore(store, (state) => state.graph);
  const picked = useStore(store, (state) => state.selection.edges);
  const { ui, layer } = useEditor();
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
        if (!broughtIntoView.has(sought)) row?.scrollIntoView({ block: "nearest" });
        if (row) broughtIntoView.add(sought);
        if (sought.focus) row?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [sought]);

  return (
    <ul ref={list} aria-label="Selected connections">
      {[...graph.edges.values()]
        .filter(({ id }) => picked.has(id))
        .map(acrossLayer(graph, layer))
        // By their names, as a list of many is read.
        .sort(
          (a, b) =>
            compareNames(nameOf(a.source), nameOf(b.source)) ||
            compareNames(nameOf(a.target), nameOf(b.target)) ||
            compareNames(connectionCalled(a.edge), connectionCalled(b.edge)),
        )
        .map((listed) => (
          <li key={listed.edge.id}>
            <PairRow listed={listed} current={sought?.edge === listed.edge.id} on />
          </li>
        ))}
    </ul>
  );
}
