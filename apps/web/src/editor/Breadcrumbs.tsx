import { cn, Menu, MenuLinkItem } from "@rudehn/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { nameOf } from "./actions.ts";
import type { Commands } from "./canvas/commands.ts";
import { useEditor } from "./canvas/ui.ts";
import { pathOfLayer, pathThrough } from "./layer.ts";
import { proposedOf, useProposal } from "./proposals.ts";

const TITLE = "truncate text-base font-semibold tracking-tight";
// How many containers there is room to name.
const SHOWN = 3;
// A name this long is kept whole, as cut down it would be no shorter to any purpose.
const SHORT = 8;
// Where the menu of the levels left out stands among those named.
const FOLDED = { id: "folded", name: "…" };
const LINK =
  "rounded-sm text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring";

/** Where this is in the model: its name, and the nodes down to the open one. On a phone, the way up and where. */
export function Breadcrumbs({ commands }: { commands: Commands }) {
  const { store, modelId, layer } = useEditor();
  const model = useStore(store, (state) => state.graph.name);
  // A layer may be one that only the proposal has.
  const proposal = useProposal(modelId);
  const path = useStore(store, useShallow((state) => pathThrough(state.graph, proposedOf(state.graph, proposal), layer)));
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
  // Deep down, those between the model and the two nearest are in one menu.
  const between = above.length > SHOWN ? above.slice(1, -2) : [];
  const shown = between.length > 0 ? [above[0]!, FOLDED, ...above.slice(-2)] : above;
  return (
    <nav aria-label="Breadcrumbs" className="max-w-full min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {shown.map((crumb, index) => {
          const { id, name } = crumb;
          const folded = crumb === FOLDED;
          const up = index === shown.length - 1;
          return (
            <li
              key={id ?? ""}
              className={cn(
                "flex items-center gap-1",
                // Each long name gives way before the current one does, and none to less than can be pointed at.
                folded || name.length <= SHORT ? "shrink-0" : "min-w-16 shrink-[4]",
                up ? "max-sm:min-w-0 max-sm:shrink-0" : "max-sm:hidden",
              )}
            >
              {folded ? (
                <Menu
                  trigger={
                    <button
                      type="button"
                      aria-label={`${between.length} more ${between.length === 1 ? "level" : "levels"}`}
                      title="More levels"
                      // A finger has 44 px to press, over the space around: a mouse finds nothing moved.
                      className={cn(
                        LINK,
                        "min-w-6 cursor-pointer px-1 text-center",
                        "pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2.5 pointer-coarse:after:-inset-y-3",
                      )}
                    >
                      {name}
                    </button>
                  }
                >
                  {between.map((level) => (
                    <MenuLinkItem
                      key={level.id}
                      render={<Link to={pathOfLayer(modelId, level.id)} />}
                      onClick={commands.leave}
                      className="py-1.5"
                    >
                      <span className="max-w-64 min-w-0 wrap-anywhere">{level.name}</span>
                    </MenuLinkItem>
                  ))}
                </Menu>
              ) : (
                <Link
                  to={pathOfLayer(modelId, id)}
                  onClick={commands.leave}
                  title={name}
                  className={cn(
                    LINK,
                    "max-w-48 min-w-6 truncate",
                    up && "max-sm:flex max-sm:-mt-0.5 max-sm:-mb-2.5 max-sm:pb-2 max-sm:-mr-1 max-sm:-ml-2 max-sm:size-11 max-sm:shrink-0 max-sm:items-center max-sm:justify-center max-sm:text-foreground",
                  )}
                >
                  {up && <ChevronLeft aria-hidden="true" className="size-5 sm:hidden" />}
                  <span className={cn(up && "max-sm:sr-only")}>
                    {up && <span className="sr-only sm:hidden">Up to </span>}
                    {name}
                  </span>
                </Link>
              )}
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground max-sm:hidden" />
            </li>
          );
        })}
        <li className="flex min-w-0 items-center sm:max-w-80">
          <h1 aria-current="page" title={nameOf(here)} className={TITLE}>
            {nameOf(here)}
          </h1>
        </li>
      </ol>
    </nav>
  );
}
