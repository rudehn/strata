import { layerView } from "@strata/core";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import {
  connectionLine,
  counted,
  label,
  linesOn,
  linksTo,
  mark,
  nodeRef,
  nodeTitle,
  placed,
  whereIs,
} from "./lines.ts";
import type { View, Workspace } from "./workspace.ts";

const input = z.strictObject({
  node: z.string().nullable().describe("The id of the node whose layer to open, or null for the top of the model."),
  from: z.int().nonnegative().optional().describe("How many lines to leave out, for the rest of a long layer."),
});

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
  const items = [
    ...nodes.map((node) => () => {
      links.node(node.id);
      const count = inside.get(node.id);
      return `${placed(view, node)}${count ? `, ${count} inside` : ""}${mark(view, node.id)}`;
    }),
    ...edges.map(({ edge, line }) => () => {
      links.connection(edge.id);
      const [source, target] = [end(edge.sourceId, line.sourceId), end(edge.targetId, line.targetId)];
      return connectionLine(view, edge, source, target) + mark(view, edge.id);
    }),
    ...standIns.map((node) => () => {
      links.node(node.id);
      const where = node.parentId === null ? "" : `, ${whereIs(view, node.parentId)}`;
      return `outside ${nodeTitle(view, node)}${where}${mark(view, node.id)}`;
    }),
  ];

  const from = given.from ?? 0;
  if (from > 0 && from >= items.length) lines.add(`Nothing from ${from} on: there are ${items.length} lines.`);
  const next = from + lines.addEach(items, from);
  if (next < items.length) {
    const node = layer === null ? "null" : names.short(layer);
    lines.note(`${items.length - next} more lines: call open_layer with node ${node} and from ${next}.`);
  }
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
