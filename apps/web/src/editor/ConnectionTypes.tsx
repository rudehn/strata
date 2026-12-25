// The toolbar's "Connections" button: the types of connection in the model, each of which can be hidden, and the key to
// how they are drawn.
import { Button, Checkbox, cn, Popover, Tooltip } from "@rudehn/ui";
import { lineLook } from "@strata/core";
import type { TypeRank } from "@strata/core";
import { Cable } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import type { ComponentProps } from "react";
import { useStore } from "zustand";
import { useEditor } from "./canvas/ui.ts";
import { viewOf } from "./layer.ts";
import { LookSample } from "./LookSample.tsx";
import { ranksOf } from "./ranks.ts";
import { typeName } from "./typeName.ts";

const NONE = "No type";

function Type({ rank: { type, count, look } }: { rank: TypeRank }) {
  const { hidden } = useEditor();
  const shown = useStore(hidden, (state) => !state.types.has(type));
  const counted = useId();
  return (
    // Having no type is not one of the types, and is set apart from them.
    <li
      className={cn(
        "col-span-full grid grid-cols-subgrid items-center",
        type === "" && "not-first:mt-1 not-first:border-t not-first:border-border not-first:pt-1",
      )}
    >
      <Checkbox
        label={typeName(type, NONE)}
        checked={shown}
        aria-describedby={counted}
        onCheckedChange={(checked) => (checked ? hidden.getState().show(type) : hidden.getState().hide(type))}
        className="min-w-0 py-1 wrap-anywhere whitespace-pre-wrap pointer-coarse:min-h-11"
      />
      <LookSample look={look} />
      <span id={counted} className="text-right text-xs text-muted-foreground tabular-nums">
        {count}
        <span className="sr-only">{count === 1 ? " connection" : " connections"}</span>
      </span>
    </li>
  );
}

// What is left between a popup and the edge of the window, as the popup has it elsewhere.
const MARGIN = 8;

/**
 * How tall the list can be: all of it where the window has the room, and else down to the middle of the last row there
 * is room to begin, so that it is seen to go on.
 */
function fitList(list: HTMLElement): void {
  const popup = list.closest<HTMLElement>('[role="dialog"]');
  const trigger = document.querySelector("[data-connections]");
  if (!popup || !trigger) return;
  // Kept over the measuring, which lets the list be as tall as it likes and so loses where it was scrolled to.
  const at = list.scrollTop;
  list.style.maxHeight = "";
  // The popup stands as far under the button as it is to stay off the window's edge.
  const room = window.innerHeight - trigger.getBoundingClientRect().bottom - MARGIN * 2;
  const allowed = room - (popup.offsetHeight - list.offsetHeight);
  if (list.offsetHeight <= allowed) return;
  const rows = [...list.children] as HTMLElement[];
  const middle = (row: HTMLElement) => row.offsetTop + row.offsetHeight / 2;
  // Never less than one row and a part of the next.
  const cut = rows.findLast((row, index) => index === 1 || middle(row) <= allowed);
  if (cut) list.style.maxHeight = `${middle(cut)}px`;
  list.scrollTop = at;
}

function List({ ranks }: { ranks: ReadonlyMap<string, TypeRank> }) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const fit = () => fitList(list.current!);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });
  return (
    /*
      Each checkbox has a hidden input, fixed in place, which would otherwise stretch the page: the list contains them. A
      scroll that reaches its end stops there.
    */
    // The most used first. With its sample beside each, the list is the key to the picture.
    <ul ref={list} aria-label="Types shown" className={cn(COLUMNS, "relative content-start overflow-y-auto overscroll-contain contain-paint")}>
      {[...ranks.values()].map((rank) => (
        <Type key={rank.type} rank={rank} />
      ))}
    </ul>
  );
}

// The types and the key under them share their columns: the name, the sample and the number.
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_2rem_2.5rem] gap-x-3 -mx-1 px-1 [scrollbar-gutter:stable]";

/** What a gray double line stands for, while the layer on screen has one. */
function DoubleKey() {
  const { store, layer, hidden } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const unseen = useStore(hidden, (state) => state.types);
  const ranks = ranksOf(graph.edges);
  if (!viewOf(graph, layer, unseen).lines.some(({ edges }) => lineLook(edges, ranks) === "double")) return null;
  return (
    // No type, so not one of the list: nothing to hide.
    // Its divider is as wide as the one above "No type", inside what the columns reach out by.
    <div className="mt-1 border-t border-border pt-1">
      <div className={cn(COLUMNS, "items-center overflow-hidden text-sm")}>
        <p className="py-1">
          <span className="sr-only">Double line: </span>
          Several kinds together
        </p>
        <LookSample look="double" />
      </div>
    </div>
  );
}

type TriggerProps = ComponentProps<typeof Button> & { ranks: ReadonlyMap<string, TypeRank> };

/** The button and what it opens. It takes what a tooltip around it hands down, and passes that to the button. */
function Trigger({ ranks, ...props }: TriggerProps) {
  const { hidden } = useEditor();
  // A hidden type that the model has no connection of hides nothing.
  const some = useStore(hidden, (state) => [...state.types].some((type) => ranks.has(type)));
  return (
    <Popover
      title="Connections"
      align="end"
      className="w-72"
      trigger={
        <Button
          {...props}
          variant="ghost"
          size="sm"
          data-connections
          aria-label={some ? "Connections, some hidden" : "Connections"}
          className={cn("relative max-lg:aspect-square max-lg:px-0", some && "lg:pr-4")}
        >
          <Cable aria-hidden="true" />
          <span className="max-lg:sr-only">Connections</span>
          {some && <span aria-hidden="true" data-some-hidden className="absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-card" />}
        </Button>
      }
    >
      {ranks.size === 0 ? (
        <p className="text-sm text-muted-foreground">There are no connections yet.</p>
      ) : (
        <>
          <List ranks={ranks} />
          <DoubleKey />
          <Button
            variant="outline"
            size="sm"
            className="mt-3 w-full"
            aria-disabled={!some}
            onClick={() => hidden.getState().showAll()}
          >
            Show all
          </Button>
        </>
      )}
    </Popover>
  );
}

export function ConnectionTypes() {
  const { store } = useEditor();
  const edges = useStore(store, (state) => state.graph.edges);
  return (
    // Where the button has its name beside it, a hint would only say it again.
    <Tooltip content="Connections" side="bottom" className="lg:hidden">
      <Trigger ranks={ranksOf(edges)} />
    </Tooltip>
  );
}
