import { cn } from "@rudehn/ui";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { List } from "lucide-react";
import { memo } from "react";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";

/** What stands for the nodes left out on one side of a layer: shaped as their cards would be, and picked to list them. */
export const MoreCard = memo(function MoreCard({ data, selected }: NodeProps<CardNode>) {
  return (
    <>
      <div
        className={cn(
          "strata-card strata-stand-in flex size-full items-center gap-2 overflow-hidden rounded-full border pr-3 pl-[18px] text-muted-foreground",
          selected && "border-ring ring-2 ring-ring/35",
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm leading-[1.125rem]">{data.count} more</span>
          <span className="truncate text-xs leading-4">outside this layer</span>
        </span>
        {/* In place of the arrow: it is picked for a list, and goes nowhere. */}
        <List aria-hidden="true" className="size-3.5 shrink-0" />
      </div>
      {/* For its lines to end at. Nothing can be connected from it or to it. */}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} isConnectable={false} />
      ))}
    </>
  );
});
