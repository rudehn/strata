import { cn } from "@rudehn/ui";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { memo } from "react";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";

/** What stands for the nodes left out on one side of a layer: faded as a stand-in is, and picked to list them. */
export const MoreCard = memo(function MoreCard({ data, selected }: NodeProps<CardNode>) {
  return (
    <>
      <div
        className={cn(
          "strata-card strata-stand-in flex size-full flex-col justify-center overflow-hidden rounded-lg border border-dashed px-3 text-muted-foreground",
          selected && "border-ring ring-2 ring-ring/35",
        )}
      >
        <span className="truncate text-sm leading-[1.125rem]">{data.count} more</span>
        <span className="truncate text-xs leading-4">outside this layer</span>
      </div>
      {/* For its lines to end at. Nothing can be connected from it or to it. */}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} isConnectable={false} />
      ))}
    </>
  );
});
