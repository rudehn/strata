// What a proposal draws of nodes: a copy of one it adds or moves, and the sign on a card that says what it would do to
// the node there. A sign's shape says what, so that color never says it alone.
import { cn } from "@rudehn/ui";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { ArrowRight, ArrowUpRight, LogOut, Pencil, Plus, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { memo } from "react";
import { nameOf } from "../actions.ts";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";
import { OutsideBody } from "./OutsideBody.tsx";
import type { Mark } from "./proposed.ts";

/** "added" and "to" are on a copy, "out" on a node that would leave the layer, and the rest on a card that is there. */
export type Sign = Mark | "added" | "to" | "out";

export const SIGNS: Record<Sign, LucideIcon> = {
  added: Plus,
  to: ArrowRight,
  moved: ArrowUpRight,
  out: LogOut,
  changed: Pencil,
  removed: X,
};

/** The sign at a card's top right corner, over its border. The card's own name says what it says. */
export function CardSign({ sign, className }: { sign: Sign; className?: string }) {
  const Icon = SIGNS[sign];
  return (
    <span
      aria-hidden="true"
      data-sign={sign}
      className={cn(
        "absolute -top-2 -right-2 flex size-[1.125rem] items-center justify-center rounded-full border",
        sign === "added" || sign === "to"
          ? "border-primary-text bg-primary-text text-background"
          : sign === "removed"
            ? "border-destructive-text bg-destructive-text text-background"
            : "border-primary-text bg-card text-primary-text",
        className,
      )}
    >
      <Icon className="size-3" strokeWidth={2.5} />
    </span>
  );
}

/**
 * A node that is only proposed, or where one would be. It takes no pointer, and the keyboard only by the button that
 * opens it, which the canvas hears.
 */
export const ProposedCard = memo(function ProposedCard({ data }: NodeProps<CardNode>) {
  const { node, kind, inside, added } = data.ghost!;
  const count = inside && (
    // As on a card: larger to hit than it looks.
    <button
      type="button"
      data-open-inside
      aria-label={`Open ${nameOf(node)}, ${inside} inside`}
      title="Open"
      className="pointer-events-auto relative -my-px -mr-1.5 ml-auto shrink-0 cursor-pointer rounded-sm border border-border px-1.5 leading-4 after:absolute after:top-1/2 after:left-1/2 after:h-8 after:w-full after:min-w-8 after:-translate-x-1/2 after:-translate-y-1/2 hover:bg-secondary-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:after:h-15 pointer-coarse:after:min-w-15 in-data-far:pointer-events-none"
    >
      {inside} inside
    </button>
  );
  return (
    <>
      {/* One that stands for what is outside looks as any card for outside does. */}
      {kind === "outside" ? (
        <OutsideBody node={node} inside={count} title={undefined} />
      ) : (
        <div className="strata-card flex size-full flex-col justify-center overflow-hidden rounded-lg border-[1.5px] border-dashed border-primary-text bg-card px-3 text-card-foreground">
          <span
            className={cn(
              "line-clamp-2 text-sm leading-[1.125rem] font-medium wrap-anywhere",
              !node.name.trim() && "text-muted-foreground italic",
            )}
          >
            {node.name.trim() ? node.name : nameOf(node)}
          </span>
          {(node.type || inside) && (
            <span className="flex gap-2 text-xs leading-4 text-muted-foreground">
              {node.type && <span className="truncate">{node.type}</span>}
              {count}
            </span>
          )}
        </div>
      )}
      {added ? <CardSign sign="added" /> : kind === "moved" && <CardSign sign="to" />}
      {/* For its lines to end at. Nothing is connected from here. */}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} isConnectable={false} />
      ))}
    </>
  );
});
