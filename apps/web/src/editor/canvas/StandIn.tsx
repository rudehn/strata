import { cn } from "@rudehn/ui";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { memo, useRef } from "react";
import { useStore } from "zustand";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";
import { useArrivalFocus } from "./focus.ts";
import { InsideButton } from "./InsideButton.tsx";
import { OutsideBody } from "./OutsideBody.tsx";
import { CardSign } from "./ProposedCard.tsx";
import { useEditor } from "./ui.ts";

/** A node outside the layer that something in it is connected to: it is looked at or opened, and not moved. */
export const StandIn = memo(function StandIn({ id, data: { mark, inside, looked } }: NodeProps<CardNode>) {
  const { store, ui } = useEditor();
  const node = useStore(store, (state) => state.graph.nodes.get(id));
  const target = useStore(ui, (state) => state.target === id);
  const card = useRef<HTMLDivElement>(null);
  useArrivalFocus(card, (asked) => "node" in asked && asked.node === id);
  if (!node) return null;
  return (
    <>
      <OutsideBody
        ref={card}
        node={node}
        struck={mark === "removed"}
        // Clear of the arrow, and with a border that shows on the fill.
        inside={inside && <InsideButton count={inside} className="mr-0 border-input" />}
        className={cn(
          looked && "border-ring ring-2 ring-ring/35",
          target && "strata-target border-ring ring-2 ring-ring",
        )}
      />
      {/* In from the corner, to sit on the round end. */}
      {mark && <CardSign sign={mark} className="-top-1.5 right-2" />}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} />
      ))}
    </>
  );
});
