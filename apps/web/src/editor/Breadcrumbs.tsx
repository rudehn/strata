import { cn } from "@rudehn/ui";
import { pathTo } from "@strata/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { nameOf } from "./actions.ts";
import type { Commands } from "./canvas/commands.ts";
import { useEditor } from "./canvas/ui.ts";
import { pathOfLayer } from "./layer.ts";

const TITLE = "truncate text-base font-semibold tracking-tight";

/** Where this is in the model: its name, and the nodes down to the open one. On a phone, the way up and where. */
export function Breadcrumbs({ commands }: { commands: Commands }) {
  const { store, modelId, layer } = useEditor();
  const model = useStore(store, (state) => state.graph.name);
  const path = useStore(store, useShallow((state) => pathTo(state.graph, layer)));
  const here = path.at(-1);
  if (!here) {
    return (
      <h1 title={model} className={cn(TITLE, "max-w-full")}>
        {model}
      </h1>
    );
  }
  const above = [
    { id: null, name: model },
    ...path.slice(0, -1).map((node) => ({ id: node.id, name: nameOf(node) })),
  ];
  return (
    <nav aria-label="Breadcrumbs" className="max-w-full min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {above.map(({ id, name }, index) => {
          const up = index === above.length - 1;
          return (
            <li key={id ?? ""} className={cn("flex min-w-0 items-center gap-1", !up && "max-sm:hidden")}>
              <Link
                to={pathOfLayer(modelId, id)}
                onClick={commands.leave}
                title={name}
                className={cn(
                  "max-w-48 min-w-6 truncate rounded-sm text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring",
                  up && "max-sm:flex max-sm:size-8 max-sm:shrink-0 max-sm:items-center max-sm:justify-center max-sm:text-foreground",
                )}
              >
                {up && <ChevronLeft aria-hidden="true" className="size-5 sm:hidden" />}
                <span className={cn(up && "max-sm:sr-only")}>
                  {up && <span className="sr-only sm:hidden">Up to </span>}
                  {name}
                </span>
              </Link>
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" />
            </li>
          );
        })}
        <li className="flex max-w-full min-w-16 shrink-0 basis-auto items-center sm:max-w-80">
          <h1 aria-current="page" title={nameOf(here)} className={TITLE}>
            {nameOf(here)}
          </h1>
        </li>
      </ol>
    </nav>
  );
}
