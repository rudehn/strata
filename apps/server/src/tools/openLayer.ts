import { layerView } from "@strata/core";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import {
  connectionLine,
  counted,
  KEEP,
  label,
  linesOn,
  linksTo,
  mark,
  nodeRef,
  nodeTitle,
  placed,
  removes,
  whereIs,
} from "./lines.ts";
import type { Item } from "./lines.ts";
import type { View, Workspace } from "./workspace.ts";

const input = z.strictObject({
  node: z.string().nullable().describe("The id of the node whose layer to open, or null for the top of the model."),
  from: z.int().nonnegative().optional().describe("How many lines to leave out, for the rest of a long layer."),
});

/** That the proposal takes something from a layer, or "" if it takes nothing. */
function removedFrom(view: View, layer: string | null): string {
  const { base, graph } = view;
  if (!removes(view)) return "";
  let nodes = 0;
  for (const node of base.nodes.values()) if (node.parentId === layer && !graph.nodes.has(node.id)) nodes += 1;
  const drawn = layerView(base, layer).lines.flatMap((line) => line.edges);
  const connections = drawn.filter((edge) => !graph.edges.has(edge.id)).length;
  const what = [nodes && counted(nodes, "node"), connections && counted(connections, "connection")]
    .filter(Boolean)
    .join(" and ");
  if (!what) return "";
  return `The open proposal removes ${what} here, which ${nodes + connections === 1 ? "is" : "are"} not shown. ${KEEP}`;
}

function open(view: View, given: z.infer<typeof input>) {
  const { graph, names } = view;
  const layer = given.node === null ? null : names.find(given.node, "node").id;
  const { nodes, standIns, lines: drawn, inside } = layerView(graph, layer);
  const outside = new Set(standIns.map((node) => node.id));
  const within = new Set(nodes.map((node) => node.id));
  const edges = drawn.flatMap((line) => line.edges.map((edge) => ({ edge, line })));

  const lines = linesOn(view);
  const links = linksTo(view);
  const opened = layer === null ? undefined : graph.nodes.get(layer)!;
  lines.add(
    opened
      ? `layer ${nodeTitle(view, opened)}, ${whereIs(view, opened.parentId)}${mark(view, opened.id)}`
      : "layer the top of the model",
  );
  lines.add(`${counted(nodes.length, "node")}, ${counted(edges.length, "connection")}, ${outside.size} outside`);

  /** An end of a connection, with the card it is drawn on where that is not the node itself. */
  const end = (id: string, card: string) => {
    const node = nodeRef(view, graph.nodes.get(id)!);
    const on = id === card ? node : `${node} inside ${nodeRef(view, graph.nodes.get(card)!)}`;
    return within.has(card) ? on : `${on} (outside this layer)`;
  };
  const items: Item[] = [
    ...nodes.map((node) => ({
      line: () => {
        const count = inside.get(node.id);
        return `${placed(view, node)}${count ? `, ${count} inside` : ""}${mark(view, node.id)}`;
      },
      link: () => links.node(node.id),
    })),
    ...edges.map(({ edge, line }) => ({
      line: () => {
        const [source, target] = [end(edge.sourceId, line.sourceId), end(edge.targetId, line.targetId)];
        return connectionLine(view, edge, source, target) + mark(view, edge.id);
      },
      link: () => links.connection(edge.id),
    })),
    ...standIns.map((node) => ({
      line: () => {
        const where = node.parentId === null ? "" : `, ${whereIs(view, node.parentId)}`;
        return `outside ${nodeTitle(view, node)}${where}${mark(view, node.id)}`;
      },
      link: () => links.node(node.id),
    })),
  ];

  const from = given.from ?? 0;
  if (from > 0 && from >= items.length) lines.add(`Nothing from ${from} on: there are ${items.length} lines.`);
  const next = from + lines.addEach(items, from);
  if (next < items.length) {
    const node = layer === null ? "null" : names.short(layer);
    lines.note(`${counted(items.length - next, "more line")}: call open_layer with node ${node} and from ${next}.`);
  }
  const gone = removedFrom(view, layer);
  if (gone) lines.note(gone);
  return {
    title: `Opened ${opened ? `"${label(opened.name)}"` : "the top"}: ${counted(nodes.length, "node")}`,
    text: lines.text(),
    links: links.all(),
  };
}

export function openLayer(workspace: Workspace): Tool<z.infer<typeof input>> {
  return {
    name: "open_layer",
    description:
      "What one layer shows: the nodes directly inside a node (or at the top) with their places and sizes, the " +
      "connections drawn there with the nodes they really join, and the nodes outside the layer that they reach.",
    input,
    run: (given) => workspace.use((view) => open(view, given)),
  };
}
