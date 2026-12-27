// A node's description on its card: see description.ts for how much of it there is room for.
import { cn } from "@rudehn/ui";
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { GraphNode } from "@strata/core";
import { useLayoutEffect, useState } from "react";
import { DESCRIPTION_CLASS, descriptionOf, linesThatFit, rootFontSize } from "./description.ts";

/**
 * How many whole lines of its description a card has room for, and what it needs to tell that: `measureName` goes on the
 * name, whose one or two lines are the font's to say. A card too low for any is left as it is, unmeasured.
 */
export function useCardDescription(node: GraphNode | undefined, row: boolean) {
  const [name, setName] = useState<HTMLElement | null>(null);
  const [nameLines, setNameLines] = useState(1);
  const text = node ? descriptionOf(node) : "";
  // Asked only of a card that may show one: the answer costs a look at the page's styles.
  const may = node !== undefined && text !== "" && node.height > DEFAULT_NODE_SIZE.height;
  const root = may ? rootFontSize() : 16;
  const room = may && linesThatFit(node.height, 1, row, root) > 0;

  useLayoutEffect(() => {
    if (!room || !name) return;
    // Laid out sizes, which the zoom does not change.
    const look = () => setNameLines(name.offsetHeight > 1.5 * root ? 2 : 1);
    look();
    if (typeof ResizeObserver === "undefined") return;
    // A font that comes late may wrap it anew.
    const observer = new ResizeObserver(look);
    observer.observe(name);
    return () => observer.disconnect();
  }, [room, name, root]);

  const lines = room ? linesThatFit(node.height, nameLines, row, root) : 0;
  return { measureName: setName, nameLines, text, lines };
}

/** Whole lines only, ending in an ellipsis where there is more. Too far out to be read, it is not seen. */
export function CardDescription({ text, lines }: { text: string; lines: number }) {
  if (lines === 0) return null;
  return (
    <span
      data-description
      className={cn(
        "mt-1.5 shrink-0 overflow-hidden [-webkit-box-orient:vertical] [display:-webkit-box] in-data-far:opacity-0",
        DESCRIPTION_CLASS,
      )}
      style={{ WebkitLineClamp: lines }}
    >
      {text}
    </span>
  );
}
