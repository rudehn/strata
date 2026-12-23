// Whether a change shows where the editor is, and if not, where it does.
import { layerView, pathTo } from "@strata/core";
import type { Graph, GraphNode, LayerId } from "@strata/core";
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

const card = (node: GraphNode | undefined) => `${node?.name}\n${node?.type}`;

/** Where to look for a change that the layer shows nothing of; null when it shows it, or there is nothing to show. */
export function changeElsewhere(before: Graph, after: Graph, layer: LayerId): Elsewhere | null {
  const nodes = changed(before.nodes, after.nodes);
  const edges = changed(before.edges, after.edges);
  if (nodes.length === 0 && edges.length === 0) return null;

  const views = [before, after].map((graph) => ({ view: layerView(graph, layer), path: pathTo(graph, layer) }));
  const drawn = new Set(views.flatMap(({ view, path }) => [...view.nodes, ...path].map(({ id }) => id)));
  const standIns = new Set(views.flatMap(({ view }) => view.standIns.map(({ id }) => id)));
  const lines = new Set(views.flatMap(({ view }) => view.lines.flatMap(({ edges }) => edges.map(({ id }) => id))));
  const [was, is] = views.map(({ view }) => view.inside) as [ReadonlyMap<string, number>, ReadonlyMap<string, number>];
  const shown =
    nodes.some(
      // A stand-in shows no more of its node than what it is called.
      (id) => drawn.has(id) || (standIns.has(id) && card(before.nodes.get(id)) !== card(after.nodes.get(id))),
    ) ||
    edges.some((id) => lines.has(id)) ||
    was.size !== is.size ||
    [...was].some(([id, count]) => is.get(id) !== count);
  if (shown) return null;

  const node = nodes.find((id) => after.nodes.has(id));
  if (node) return { layer: layerOf(after, node), target: { node } };
  const edge = edges.find((id) => after.edges.has(id));
  if (edge) return { layer: layerOfEdge(after, edge, layer), target: { edge } };
  // Only removals: the first place one was that is still there.
  const left = [
    ...nodes.map((id) => layerOf(before, id)),
    ...edges.map((id) => layerOf(before, before.edges.get(id)!.sourceId)),
  ];
  return { layer: left.find((at) => at === null || after.nodes.has(at)) ?? null };
}
