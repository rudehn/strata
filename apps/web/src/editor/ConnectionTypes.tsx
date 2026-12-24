// The toolbar's "Connections" button: the types of connection in the model, each of which can be hidden.
import { Button, Checkbox, cn, Popover, Tooltip } from "@rudehn/ui";
import type { TypeRank } from "@strata/core";
import { Cable } from "lucide-react";
import { useId } from "react";
import type { ComponentProps } from "react";
import { useStore } from "zustand";
import { useEditor } from "./canvas/ui.ts";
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
      className="w-64"
      trigger={
        <Button {...props} variant="ghost" size="icon" aria-label={some ? "Connections, some hidden" : "Connections"}>
          <Cable aria-hidden="true" />
          {some && <span aria-hidden="true" data-some-hidden className="absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-card" />}
        </Button>
      }
    >
      {ranks.size === 0 ? (
        <p className="text-sm text-muted-foreground">There are no connections yet.</p>
      ) : (
        <>
          {/*
            Each checkbox has a hidden input, fixed in place, which would otherwise stretch the page: the list contains
            them. A scroll that reaches its end stops there.
          */}
          {/* The most used first. With its sample beside each, the list is the key to the picture. */}
          <ul
            aria-label="Types shown"
            className="-mx-1 grid max-h-[min(18rem,50dvh)] grid-cols-[minmax(0,1fr)_auto_auto] content-start gap-x-3 overflow-y-auto overscroll-contain px-1 contain-paint"
          >
            {[...ranks.values()].map((rank) => (
              <Type key={rank.type} rank={rank} />
            ))}
          </ul>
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
    <Tooltip content="Connections" side="bottom">
      <Trigger ranks={ranksOf(edges)} className="relative" />
    </Tooltip>
  );
}
