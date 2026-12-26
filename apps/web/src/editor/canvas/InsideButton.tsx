import { cn } from "@rudehn/ui";
import type { ComponentProps } from "react";

/**
 * How much is in the node of a card, which opens it. A click on it is heard by the canvas, which is one listener rather
 * than one for every card. To hit, it is larger than it looks, enough also where a large layer opens at three quarters,
 * and too far out to be read it is not there to be hit at all.
 */
export function InsideButton({ count, className, ...props }: ComponentProps<"button"> & { count: number }) {
  return (
    <button
      type="button"
      data-open-inside
      title="Open"
      {...props}
      className={cn(
        "relative -my-px -mr-1.5 ml-auto shrink-0 cursor-pointer rounded-sm border border-border px-1.5 leading-4 after:absolute after:top-1/2 after:left-1/2 after:h-8 after:w-full after:min-w-8 after:-translate-x-1/2 after:-translate-y-1/2 hover:bg-secondary-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:after:h-15 pointer-coarse:after:min-w-15 in-data-far:pointer-events-none",
        className,
      )}
    >
      {count} inside
    </button>
  );
}
