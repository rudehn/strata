// What a card shows of its node's description, which goes by the card's own height: as many whole lines as fit under the
// name and what stands under that, and none on a card of the default height.
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { GraphNode } from "@strata/core";

/** How the name and the description are drawn on a card. What measures them for the panel draws them so too. */
export const NAME_CLASS = "line-clamp-2 text-sm leading-[1.125rem] font-medium wrap-anywhere";
export const DESCRIPTION_CLASS = "text-xs leading-4 wrap-anywhere";

/** The width the panel gives a card to show its description, and the most lines it makes it tall enough for. */
export const DESCRIBED_WIDTH = 232;
export const MOST_LINES = 5;

// In pixels of a 16px root font: what the text is sized by, as the name is.
const NAME_LINE = 18;
const ROW = 16;
const LINE = 16;
const GAP = 6;
/** Above and below, as at the sides. */
const PADDING = 12;
const BORDER = 1;

/** The root font's size, which the reader may have set, and the text of the cards goes by. */
export function rootFontSize(): number {
  return (typeof document === "undefined" ? 0 : parseFloat(getComputedStyle(document.documentElement).fontSize)) || 16;
}

/** How wide the text of a card this wide is. */
export const textWidth = (width: number, root = 16) => width - 2 * BORDER - (2 * PADDING * root) / 16;

/** All of a card but the lines of its description. */
function aroundLines(nameLines: number, row: boolean, root: number): number {
  return 2 * BORDER + ((2 * PADDING + nameLines * NAME_LINE + (row ? ROW : 0) + GAP) * root) / 16;
}

/**
 * The height that holds so many lines of a description.
 *
 * @param row Whether a type or what is inside stands under the name.
 */
export function heightFor(lines: number, nameLines: number, row: boolean, root = 16): number {
  return Math.ceil(aroundLines(nameLines, row, root) + (lines * LINE * root) / 16);
}

/** How many whole lines of a description a card of this height has room for. */
export function linesThatFit(height: number, nameLines: number, row: boolean, root = 16): number {
  if (height <= DEFAULT_NODE_SIZE.height) return 0;
  return Math.max(0, Math.floor((height - aroundLines(nameLines, row, root)) / ((LINE * root) / 16)));
}

/** A description as one run of text, its line breaks read as spaces. */
export const descriptionOf = (node: GraphNode) => node.description.replace(/\s+/g, " ").trim();
