// Which layer of the model the editor is on, and what it shows.
import { layerView, pathTo } from "@strata/core";
import type { Graph, GraphNode, LayerId, LayerView, MoreId, Point } from "@strata/core";
import type { Viewport } from "@xyflow/react";
import { nameOf } from "./actions.ts";
import type { Selection } from "./store.ts";

/**
 * Something to select, and to bring into view: a node, with others of its layer if it is one of several. What is only
 * proposed cannot be selected, and is only brought into view.
 */
export type Target = { node: string; with?: readonly string[] } | { edge: string } | { proposed: readonly string[] };

/**
 * The graph that a layer, or a node, is read from while a proposal is open: the model as it is wherever it has it, and
 * the proposed one only for what only that one has. So a real container is never shown as, or lost to, what is only
 * proposed of it.
 */
export const graphFor = (graph: Graph, proposed: Graph, id: LayerId): Graph =>
  id === null || graph.nodes.has(id) ? graph : proposed;

/** The nodes from the top down to this one, each read as graphFor says. Empty for the top, and for what neither has. */
export function pathThrough(graph: Graph, proposed: Graph, layer: LayerId): readonly GraphNode[] {
  const from = graphFor(graph, proposed, layer);
  if (from === graph) return pathTo(graph, layer);
  const node = from.nodes.get(layer!);
  return node ? [...pathThrough(graph, proposed, node.parentId), node] : [];
}

/** How far the panel is scrolled, and for what it shows. */
export interface Scrolled {
  about: string;
  top: number;
}

/** What one step in the browser's history keeps, from when it is left until it is come back to. */
export interface Step {
  layer: LayerId;
  selection: Selection;
  looking: string | null;
  listing: MoreId | "own" | null;
  /** The long list that was shown in full. */
  full: string | null;
  details: boolean;
  /** The connection marked among those of a selected line. */
  sought: string | null;
  scrolled: Scrolled | null;
  /** Not known of a layer that was left before it was drawn. */
  viewport: Viewport | undefined;
}

// By the key that the router gives each step. They last as long as the page, also through leaving a model.
const steps = new Map<string, Step>();

/** What of a step is still there to be shown: what has been deleted or moved away since is left out. */
export function stillThere(view: LayerView, { selection, looking, listing, sought }: Step) {
  const nodes = new Set(view.nodes.map(({ id }) => id));
  // As keptEdges has it of a layer that stays open: a line that was selected is selected whole, with what it has
  // gained, as a part of it would be deleted unseen. A connection that is all that was selected stays on its own, as
  // the panel shows that very one.
  const alone = selection.edges.size === 1 && selection.nodes.size === 0;
  const picked = ({ id }: { id: string }) => selection.edges.has(id);
  const lines = view.lines.filter((line) => line.edges.some(picked));
  const drawn = lines.flatMap((line) => (alone ? line.edges.filter(picked) : line.edges));
  const edges = new Set([...drawn, ...view.own.filter(picked)].map(({ id }) => id));
  const listed = listing === "own" ? view.own.length > 0 : view.more.some(({ id }) => id === listing);
  return {
    selection: {
      nodes: new Set([...selection.nodes].filter((id) => nodes.has(id))),
      edges,
    },
    sought: sought !== null && edges.has(sought) ? sought : null,
    looking: view.standIns.some(({ id }) => id === looking) ? looking : null,
    listing: listed ? listing : null,
  };
}

/** What the editor remembers of its layers for as long as the page is open. None of it is drawn. */
export function createMemory() {
  const viewports = new Map<LayerId, Viewport>();
  // What each layer that has been open was inside, from the top down to itself, for when it has gone.
  const trails = new Map<string, { id: string; name: string }[]>();
  // What the next layer opened is to have selected, and what its canvas is then to bring into view.
  let asked: { layer: LayerId; target: Target } | undefined;
  let show: Target | undefined;
  // What is to have the keyboard as soon as it is drawn.
  let focus: Target | undefined;
  let standing: LayerId = null;
  let drawn: LayerId | undefined;
  return {
    /** The layer whose canvas is drawn, which alone has a view to be kept, or undefined while none is. */
    draws(layer: LayerId | undefined): void {
      drawn = layer;
    },
    drawn: () => drawn,
    stepOf: (key: string) => steps.get(key),
    keepStep(key: string, step: Step): void {
      steps.set(key, step);
    },
    /** Where the nodes without a position were put. */
    places: new Map<string, Point>(),
    /**
     * The layer to show for the one asked for: that one, or else the nearest container of it that is left, or the top.
     * The containers are noted while it is there. With a proposal open, a layer that only it has is there too.
     */
    standingLayer(graph: Graph, asked: LayerId, proposed: Graph = graph): LayerId {
      if (asked === null) return null;
      const has = (id: string) => graph.nodes.has(id) || proposed.nodes.has(id);
      if (has(asked)) {
        trails.set(asked, pathThrough(graph, proposed, asked).map((node) => ({ id: node.id, name: nameOf(node) })));
        return asked;
      }
      return trails.get(asked)?.findLast(({ id }) => has(id))?.id ?? null;
    },
    /** What a layer that has gone was called, if it was ever seen. */
    lostName: (layer: string) => trails.get(layer)?.at(-1)?.name,
    /** How the layer was left, if it has been. */
    viewportOf: (layer: LayerId) => viewports.get(layer),
    keepViewport(layer: LayerId, viewport: Viewport): void {
      viewports.set(layer, viewport);
    },
    ask(layer: LayerId, target: Target | undefined): void {
      asked = target && { layer, target };
    },
    /** What was asked for in the layer, once. */
    takeAsked(layer: LayerId): Target | undefined {
      const target = asked?.layer === layer ? asked.target : undefined;
      asked = undefined;
      return target;
    },
    stand(layer: LayerId): void {
      standing = layer;
    },
    /** The layer on screen now, for what was made in one and is pressed in another, as a message's button is. */
    standing: (): LayerId => standing,
    toFocus(target: Target | undefined): void {
      focus = target;
    },
    /** Whether what is being drawn is what waits for the keyboard; yes only once. */
    claimFocus(is: (target: Target) => boolean): boolean {
      if (!focus || !is(focus)) return false;
      focus = undefined;
      return true;
    },
    /** For the canvas about to be drawn. */
    toShow(target: Target | undefined): void {
      show = target;
    },
    /** Once. */
    takeShown(): Target | undefined {
      const target = show;
      show = undefined;
      return target;
    },
  };
}

export type Memory = ReturnType<typeof createMemory>;

export const pathOfLayer = (modelId: string, layer: LayerId) => `/models/${modelId}${layer === null ? "" : `/${layer}`}`;

export const selectionOf = (target: Target | undefined): Selection => ({
  nodes: new Set(target && "node" in target ? [target.node, ...(target.with ?? [])] : []),
  edges: new Set(target && "edge" in target ? [target.edge] : []),
});

export const sameSelection = (a: Selection, b: Selection): boolean =>
  a.nodes.size === b.nodes.size &&
  a.edges.size === b.edges.size &&
  [...a.nodes].every((id) => b.nodes.has(id)) &&
  [...a.edges].every((id) => b.edges.has(id));

/** What of a selection to bring into view and give the keyboard to. */
export function targetOf({ nodes, edges }: Selection): Target | undefined {
  const [first, ...others] = nodes;
  if (first !== undefined) return { node: first, with: others };
  const [edge] = edges;
  return edge === undefined ? undefined : { edge };
}

/**
 * The names of a node and what it is in, from the top down, such as "Rack / Server"; empty for null. Each is worked out
 * once, so that a whole model takes one walk however deep it is.
 * @param below A node to start under, leaving out its name and those above it.
 */
export function wayTo(graph: Pick<Graph, "nodes">, below: LayerId = null): (id: LayerId) => string {
  const known = new Map<string, string>();
  return (id) => {
    const above: GraphNode[] = [];
    let at = id;
    while (at !== null && at !== below && !known.has(at)) {
      const node = graph.nodes.get(at)!;
      above.push(node);
      at = node.parentId;
    }
    let way = at === null || at === below ? "" : known.get(at)!;
    for (const node of above.reverse()) known.set(node.id, (way = way ? `${way} / ${nameOf(node)}` : nameOf(node)));
    return way;
  };
}

/** Where each node is, to be said after its name. One for a whole list, so that each way up is walked once. */
export function whereAbouts(graph: Pick<Graph, "nodes">): (node: GraphNode) => string {
  const way = wayTo(graph);
  return (node) => {
    const containers = way(node.parentId);
    return containers ? `in ${containers}` : "at the top";
  };
}

export const whereIs = (graph: Graph, node: GraphNode): string => whereAbouts(graph)(node);

/** Whether a node is somewhere inside the layer. */
export function within(graph: Pick<Graph, "nodes">, layer: LayerId, node: GraphNode): boolean {
  if (layer === null) return true;
  for (let at = node.parentId; at !== null; at = graph.nodes.get(at)!.parentId) if (at === layer) return true;
  return false;
}

/** What to select on coming up from `from`: the node of this layer that was, or held, the one left. */
export function leftBehind(graph: Graph, from: LayerId, layer: LayerId, proposed: Graph = graph): Target | undefined {
  const node = pathThrough(graph, proposed, from).find(({ parentId }) => parentId === layer);
  return node && { node: node.id };
}

/**
 * The layer to see a connection in: this one if it is drawn on its own here, or else where one of its ends is, on its
 * own if it can be.
 * @param hidden The types not drawn. The connection's own counts as drawn, as going to it shows it.
 */
export function layerOfEdge(graph: Graph, edgeId: string, layer: LayerId, hidden: ReadonlySet<string>): LayerId {
  const edge = graph.edges.get(edgeId);
  if (!edge) return layer;
  const others = new Set(hidden);
  others.delete(edge.type);
  const ends = [layerOf(graph, edge.sourceId), layerOf(graph, edge.targetId)];
  const alone = (at: LayerId) =>
    layerView(graph, at, others).lines.some(({ edges }) => edges.length === 1 && edges[0]!.id === edgeId);
  return [layer, ...ends].find(alone) ?? ends[0]!;
}

/** Where a node is seen: the layer it is in. */
export const layerOf = (graph: Graph, nodeId: string): LayerId => graph.nodes.get(nodeId)?.parentId ?? null;

interface Kept {
  layer: LayerId;
  nodes: Graph["nodes"];
  edges: Graph["edges"];
  hidden: ReadonlySet<string>;
  view: LayerView;
}

// One layer is on screen at a time, so only the last is kept.
let kept: Kept | undefined;

function sameContainers(before: Graph["nodes"], after: Graph["nodes"]): boolean {
  if (before.size !== after.size) return false;
  for (const [id, node] of after) {
    const was = before.get(id);
    if (was !== node && was?.parentId !== node.parentId) return false;
  }
  return true;
}

/** The nodes as the model now has them, in the same list if none has changed. */
function fresh(nodes: readonly GraphNode[], graph: Graph): readonly GraphNode[] {
  const now = nodes.map(({ id }) => graph.nodes.get(id)!);
  return now.every((node, index) => node === nodes[index]) ? nodes : now;
}

function freshMore(more: LayerView["more"], graph: Graph): LayerView["more"] {
  const now = more.map((card) => {
    const nodes = fresh(card.nodes, graph);
    return nodes === card.nodes ? card : { ...card, nodes };
  });
  return now.every((card, index) => card === more[index]) ? more : now;
}

/**
 * Whether which cards are left out of a side may have changed with no change but to nodes: between equals it goes by
 * name. Where nothing is left out, no name bears on it.
 */
function reordered(view: LayerView, graph: Graph): boolean {
  if (view.more.length === 0) return false;
  const renamed = (node: GraphNode) => graph.nodes.get(node.id)!.name !== node.name;
  return view.standIns.some(renamed) || view.more.some((card) => card.nodes.some(renamed));
}

/**
 * What the layer shows. It is worked out anew only when a node changes its container, comes or goes, a connection
 * changes, a type of connection is hidden or shown, or a name that settles what is left out changes: other renaming and
 * moving of nodes, which happens far more often, only swaps in their new selves.
 */
export function viewOf(graph: Graph, layer: LayerId, hidden: ReadonlySet<string>): LayerView {
  const same = kept?.layer === layer && kept.edges === graph.edges && kept.hidden === hidden;
  if (same && kept!.nodes === graph.nodes) return kept!.view;
  if (!same || !sameContainers(kept!.nodes, graph.nodes) || reordered(kept!.view, graph)) {
    kept = { layer, nodes: graph.nodes, edges: graph.edges, hidden, view: layerView(graph, layer, hidden) };
  } else {
    const { view } = kept!;
    const nodes = fresh(view.nodes, graph);
    const standIns = fresh(view.standIns, graph);
    const more = freshMore(view.more, graph);
    const unchanged = nodes === view.nodes && standIns === view.standIns && more === view.more;
    kept = { ...kept!, nodes: graph.nodes, view: unchanged ? view : { ...view, nodes, standIns, more } };
  }
  return kept.view;
}
