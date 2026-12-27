// What a proposal draws of nodes: a copy of one it adds or moves, and the sign on a card that says what it would do to
// the node there. A sign's shape says what, so that color never says it alone.
import { cn } from "@rudehn/ui";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { ArrowRight, ArrowUpRight, LogOut, Pencil, Plus, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { memo } from "react";
import { nameOf } from "../actions.ts";
import { CardDescription, useCardDescription } from "./CardDescription.tsx";
import { NAME_CLASS } from "./description.ts";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";
import { InsideButton } from "./InsideButton.tsx";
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
  const row = Boolean(node.type || inside);
  const { measureName, text, lines } = useCardDescription(kind === "outside" ? undefined : node, row);
  return (
    <>
      {/* One that stands for what is outside looks as any card for outside does. It is never said what is in it. */}
      {kind === "outside" ? (
        <OutsideBody node={node} title={undefined} />
      ) : (
        <div className="strata-card flex size-full flex-col justify-center overflow-hidden rounded-lg border-[1.5px] border-dashed border-primary-text bg-card px-3 text-card-foreground">
          <span
            ref={measureName}
            className={cn(
              NAME_CLASS,
              !node.name.trim() && "text-muted-foreground italic",
            )}
          >
            {node.name.trim() ? node.name : nameOf(node)}
          </span>
          {row && (
            <span className="flex gap-2 text-xs leading-4 text-muted-foreground">
              {node.type && <span className="truncate">{node.type}</span>}
              {inside && (
                <InsideButton count={inside} aria-label={`Open ${nameOf(node)}, ${inside} inside`} className="pointer-events-auto" />
              )}
            </span>
          )}
          <CardDescription text={text} lines={lines} />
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
