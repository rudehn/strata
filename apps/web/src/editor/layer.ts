// Which layer of the model the editor is on, and what it shows.
import { layerView } from "@strata/core";
import type { Graph, GraphNode, LayerId, LayerView } from "@strata/core";

/** Where a node is seen: the layer it is in. */
export const layerOf = (graph: Graph, nodeId: string): LayerId => graph.nodes.get(nodeId)?.parentId ?? null;

interface Kept {
  layer: LayerId;
  nodes: Graph["nodes"];
  edges: Graph["edges"];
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

/**
 * What the layer shows. It is worked out anew only when a node changes its container, comes or goes, or a connection
 * changes: renaming and moving nodes, which happens far more often, only swaps in their new selves.
 */
export function viewOf(graph: Graph, layer: LayerId): LayerView {
  if (!kept || kept.layer !== layer || kept.edges !== graph.edges || !sameContainers(kept.nodes, graph.nodes)) {
    kept = { layer, nodes: graph.nodes, edges: graph.edges, view: layerView(graph, layer) };
  } else if (kept.nodes !== graph.nodes) {
    const nodes = fresh(kept.view.nodes, graph);
    const standIns = fresh(kept.view.standIns, graph);
    const same = nodes === kept.view.nodes && standIns === kept.view.standIns;
    kept = { ...kept, nodes: graph.nodes, view: same ? kept.view : { ...kept.view, nodes, standIns } };
  }
  return kept.view;
}

/** Whether neither is of the layer, so that a connection between them would not be shown in it. */
export function bothOutside(graph: Graph, layer: LayerId, a: string, b: string): boolean {
  const { nodes } = viewOf(graph, layer);
  return !nodes.some(({ id }) => id === a || id === b);
}
