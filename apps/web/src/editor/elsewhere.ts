// Whether a change shows where the editor is, and if not, where it does.
import { layerView, pathTo } from "@strata/core";
import type { Graph, LayerId } from "@strata/core";
import { layerOf, layerOfEdge } from "./layer.ts";
import type { Target } from "./layer.ts";

export interface Elsewhere {
  layer: LayerId;
  target?: Target;
}

/** The ids of what differs, whether changed, added or removed. */
function changed<T>(before: ReadonlyMap<string, T>, after: ReadonlyMap<string, T>): string[] {
  return [
    ...[...after].filter(([id, record]) => before.get(id) !== record).map(([id]) => id),
    ...[...before.keys()].filter((id) => !after.has(id)),
  ];
}

/** What a card, or the path above a layer, shows of a node. */
const CARD = ["name", "type", "x", "y", "width", "height", "parentId"] as const;
const PATH = ["name", "parentId"] as const;
const STAND_IN = ["name", "type"] as const;
const LINE = ["name", "type", "color", "pattern", "sourceId", "targetId"] as const;

const differs = <T>(before: T | undefined, after: T | undefined, fields: readonly (keyof T)[]) =>
  fields.some((field) => before?.[field] !== after?.[field]);

/**
 * Where to look for a change that the layer shows nothing of; null when it shows it, or there is nothing to show.
 * @param panel The ids of what the panel is about, of which everything is on screen.
 * @param hidden The types of connection that are not drawn.
 */
export function changeElsewhere(
  before: Graph,
  after: Graph,
  layer: LayerId,
  panel: ReadonlySet<string> = new Set(),
  hidden: ReadonlySet<string> = new Set(),
): Elsewhere | null {
  const nodes = changed(before.nodes, after.nodes);
  const edges = changed(before.edges, after.edges);
  if (nodes.length === 0 && edges.length === 0) return null;

  const views = [before, after].map((graph) => ({ view: layerView(graph, layer, hidden), path: pathTo(graph, layer) }));
  const ids = (list: (view: (typeof views)[number]) => readonly { id: string }[]) =>
    new Set(views.flatMap((view) => list(view).map(({ id }) => id)));
  const cards = ids(({ view }) => view.nodes);
  const path = ids(({ path }) => path);
  const standIns = ids(({ view }) => view.standIns);
  const lines = ids(({ view }) => view.lines.flatMap(({ edges }) => edges));
  const [was, is] = views.map(({ view }) => view.inside) as [ReadonlyMap<string, number>, ReadonlyMap<string, number>];
  const nodeShows = (id: string) => {
    const [from, to] = [before.nodes.get(id), after.nodes.get(id)];
    return (
      panel.has(id) ||
      (cards.has(id) && differs(from, to, CARD)) ||
      (path.has(id) && differs(from, to, PATH)) ||
      (standIns.has(id) && differs(from, to, STAND_IN))
    );
  };
  const edgeShows = (id: string) =>
    panel.has(id) || (lines.has(id) && differs(before.edges.get(id), after.edges.get(id), LINE));
  const shown =
    nodes.some(nodeShows) ||
    edges.some(edgeShows) ||
    // What a card says is inside it.
    was.size !== is.size ||
    [...was].some(([id, count]) => is.get(id) !== count);
  if (shown) return null;

  const node = nodes.find((id) => after.nodes.has(id));
  if (node) return { layer: layerOf(after, node), target: { node } };
  const edge = edges.find((id) => after.edges.has(id));
  if (edge) return { layer: layerOfEdge(after, edge, layer, hidden), target: { edge } };
  // Only removals: the first place one was that is still there.
  const left = [
    ...nodes.map((id) => layerOf(before, id)),
    ...edges.map((id) => layerOf(before, before.edges.get(id)!.sourceId)),
  ];
  return { layer: left.find((at) => at === null || after.nodes.has(at)) ?? null };
}
