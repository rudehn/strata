import { cn } from "@rudehn/ui";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { memo, useRef } from "react";
import { useStore } from "zustand";
import { nameOf } from "../actions.ts";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";
import { useArrivalFocus } from "./focus.ts";
import { CardSign } from "./ProposedCard.tsx";
import { useEditor } from "./ui.ts";

/** A node outside the layer that something in it is connected to: faded, and not to be changed from here. */
export const StandIn = memo(function StandIn({ id, data: { mark } }: NodeProps<CardNode>) {
  const { store, ui } = useEditor();
  const node = useStore(store, (state) => state.graph.nodes.get(id));
  const target = useStore(ui, (state) => state.target === id);
  const card = useRef<HTMLDivElement>(null);
  useArrivalFocus(card, (asked) => "node" in asked && asked.node === id);
  if (!node) return null;
  return (
    <>
      <div
        ref={card}
        title={node.name}
        className={cn(
          "strata-card strata-stand-in flex size-full flex-col justify-center overflow-hidden rounded-lg border border-dashed px-3 text-muted-foreground",
          target && "strata-target border-ring ring-2 ring-ring",
        )}
      >
        <span
          className={cn(
            "line-clamp-2 text-sm leading-[1.125rem] wrap-anywhere",
            !node.name.trim() && "italic",
            mark === "removed" && "line-through",
          )}
        >
          {node.name.trim() ? node.name : nameOf(node)}
        </span>
        {node.type && <span className="truncate text-xs leading-4">{node.type}</span>}
      </div>
      {mark && <CardSign sign={mark} />}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} />
      ))}
    </>
  );
});
