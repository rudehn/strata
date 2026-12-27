// Whether the cards of one node or several show their descriptions, which goes by their height: switched on, a card is
// made wide and tall enough for its own, and switched off it has the default size again.
import { Switch } from "@rudehn/ui";
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { Graph, GraphNode } from "@strata/core";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { nameOf, resizeNodes } from "../actions.ts";
import {
  DESCRIBED_WIDTH,
  DESCRIPTION_CLASS,
  descriptionOf,
  heightFor,
  linesThatFit,
  MOST_LINES,
  NAME_CLASS,
  rootFontSize,
  textWidth,
} from "../canvas/description.ts";
import { linesIn, loadCardFonts } from "../canvas/measureText.ts";
import { useRefuse } from "../notices.ts";
import type { EditorState } from "../store.ts";

/** Those of these that have a description, and of them which have a row under the name. */
function described(graph: Graph, ids: readonly string[]) {
  const nodes = ids.flatMap((id) => graph.nodes.get(id) ?? []).filter((node) => descriptionOf(node) !== "");
  const holders = new Set<string | null>();
  for (const { parentId } of graph.nodes.values()) holders.add(parentId);
  return nodes.map((node) => ({ node, row: node.type !== "" || holders.has(node.id) }));
}

const nameLines = (node: GraphNode, width: number, root: number) =>
  linesIn(NAME_CLASS, nameOf(node), textWidth(width, root), (18 * root) / 16);

/** Whether a card has room for a line of its description, measuring only where the name's lines decide it. */
function shows({ node, row }: { node: GraphNode; row: boolean }, root: number): boolean {
  if (linesThatFit(node.height, 1, row, root) === 0) return false;
  return linesThatFit(node.height, 2, row, root) > 0 || nameLines(node, node.width, root) === 1;
}

/** The size at which a card shows all of its description, up to the most it is made for. */
function describedSize({ node, row }: { node: GraphNode; row: boolean }, root: number) {
  const lines = linesIn(DESCRIPTION_CLASS, descriptionOf(node), textWidth(DESCRIBED_WIDTH, root), root);
  const height = heightFor(Math.min(lines, MOST_LINES), nameLines(node, DESCRIBED_WIDTH, root), row, root);
  return { width: DESCRIBED_WIDTH, height };
}

export function DescriptionSwitch({ store, ids }: { store: StoreApi<EditorState>; ids: readonly string[] }) {
  const graph = useStore(store, (state) => state.graph);
  const refuse = useRefuse();
  const cards = described(graph, ids);
  const root = cards.length > 0 ? rootFontSize() : 16;
  const on = cards.length > 0 && cards.every((card) => shows(card, root));

  async function turn(show: boolean): Promise<void> {
    if (show) {
      const names = cards.map(({ node }) => nameOf(node)).join(" ");
      await loadCardFonts(names, cards.map(({ node }) => descriptionOf(node)).join(" "));
    }
    // As the model is now: the fonts may have taken a moment.
    const now = described(store.getState().graph, ids);
    const sizes = new Map(now.map((card) => [card.node.id, show ? describedSize(card, rootFontSize()) : DEFAULT_NODE_SIZE]));
    const error = resizeNodes(store, sizes, (what, changed) => {
      const whose = changed === 1 ? "its card" : "their cards";
      return show ? `Show the description of ${what} on ${whose}` : `Take the description of ${what} off ${whose}`;
    });
    if (error !== null) refuse("The cards were not changed", error);
  }

  return (
    <Switch
      label="Description on the card"
      className="self-start"
      checked={on}
      disabled={cards.length === 0}
      onCheckedChange={(show) => void turn(show)}
    />
  );
}
