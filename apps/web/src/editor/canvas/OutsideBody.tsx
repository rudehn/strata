import { cn } from "@rudehn/ui";
import type { GraphNode } from "@strata/core";
import { ArrowUpRight } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { nameOf } from "../actions.ts";

interface Props extends ComponentProps<"div"> {
  node: GraphNode;
  struck?: boolean;
  /** What stands after the type, on the line under the name. */
  inside?: ReactNode;
}

/**
 * A node outside the layer: round and filled where the layer's own are square and bordered, with an arrow that says it
 * is somewhere else.
 */
export function OutsideBody({ node, struck, inside, className, ...props }: Props) {
  return (
    <div
      title={node.name}
      {...props}
      className={cn(
        // The border takes no room of its own to the eye: it is there for what shows on it, as a pointer's does.
        "strata-card strata-stand-in relative flex size-full flex-col justify-center rounded-full border pr-[34px] pl-[18px] text-muted-foreground",
        className,
      )}
    >
      <span
        className={cn(
          "line-clamp-2 text-sm leading-[1.125rem] wrap-anywhere",
          !node.name.trim() && "italic",
          struck && "line-through",
        )}
      >
        {node.name.trim() ? node.name : nameOf(node)}
      </span>
      {(node.type || inside) && (
        <span className="flex gap-2 text-xs leading-4">
          {node.type && <span className="truncate">{node.type}</span>}
          {inside}
        </span>
      )}
      {/* 13px from the card's edge, its border being one of them. */}
      <ArrowUpRight aria-hidden="true" className="absolute top-1/2 right-3 size-3.5 -translate-y-1/2" />
    </div>
  );
}
