// Lists of connections, and their ends, each row of which leads somewhere.
import { Button } from "@rudehn/ui";
import { connectionsFromInside } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, MoreId } from "@strata/core";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { compareNames } from "../../lib/order.ts";
import { nameOf } from "../actions.ts";
import { useCommands } from "../canvas/commands.ts";
import { connectionCalled } from "../canvas/lineWords.ts";
import { useEditor } from "../canvas/ui.ts";
import { viewOf, wayTo, whereIs } from "../layer.ts";
import type { EditorState } from "../store.ts";

export const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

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
export function End({ node, label, icon, before, after, type }: EndProps) {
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

export function Heading({ children }: { children: string }) {
  return <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>;
}

export function Connections({ graph, node }: { graph: Graph; node: GraphNode }) {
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
export function FromInside({ store, id }: { store: StoreApi<EditorState>; id: string }) {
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
export function More({ store, id }: { store: StoreApi<EditorState>; id: MoreId }) {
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
export function Own({ store }: { store: StoreApi<EditorState> }) {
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

/** The selected connections, as when one line stands for several: each can be gone to. */
export function Selected({ store }: { store: StoreApi<EditorState> }) {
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
        row?.scrollIntoView({ block: "nearest" });
        if (sought.focus) row?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [sought]);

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
