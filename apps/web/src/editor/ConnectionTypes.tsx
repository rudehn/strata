// The toolbar's "Connections" button: the types of connection in the model, each of which can be hidden.
import { Button, Checkbox, Popover, Tooltip } from "@rudehn/ui";
import type { GraphEdge } from "@strata/core";
import { Cable } from "lucide-react";
import { useId, useMemo } from "react";
import type { ComponentProps } from "react";
import { useStore } from "zustand";
import { useEditor } from "./canvas/ui.ts";

const NONE = "No type";
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** How many connections have each type. */
function countsOf(edges: ReadonlyMap<string, GraphEdge>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { type } of edges.values()) counts.set(type, (counts.get(type) ?? 0) + 1);
  return counts;
}

/**
 * What a type is listed as. One with spaces at its ends is quoted, or it would look like its twin without them. One
 * that would read as having none, or as nothing at all, is also marked as a type.
 */
function labelOf(type: string): string {
  if (type === "") return NONE;
  const text = type.trim();
  const quoted = `“${type}”`;
  if (text === "" || text.toLowerCase() === NONE.toLowerCase()) return `${quoted} (a type)`;
  return text === type ? type : quoted;
}

function Type({ type, count }: { type: string; count: number }) {
  const { hidden } = useEditor();
  const shown = useStore(hidden, (state) => !state.types.has(type));
  const counted = useId();
  return (
    // Having no type is not one of the types, and is set apart from them.
    <li className={type === "" ? "flex items-center gap-3 not-first:mt-1 not-first:border-t not-first:border-border not-first:pt-1" : "flex items-center gap-3"}>
      <Checkbox
        label={labelOf(type)}
        checked={shown}
        aria-describedby={counted}
        onCheckedChange={(checked) => (checked ? hidden.getState().show(type) : hidden.getState().hide(type))}
        className="min-w-0 flex-1 py-1 wrap-anywhere whitespace-pre-wrap pointer-coarse:min-h-11"
      />
      <span id={counted} className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {count}
        <span className="sr-only">{count === 1 ? " connection" : " connections"}</span>
      </span>
    </li>
  );
}

type TriggerProps = ComponentProps<typeof Button> & { counts: ReadonlyMap<string, number> };

/** The button and what it opens. It takes what a tooltip around it hands down, and passes that to the button. */
function Trigger({ counts, ...props }: TriggerProps) {
  const { hidden } = useEditor();
  // A hidden type that the model has no connection of hides nothing.
  const some = useStore(hidden, (state) => [...state.types].some((type) => counts.has(type)));
  const types = [...counts.keys()].sort((a, b) => Number(a === "") - Number(b === "") || collator.compare(a, b));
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
      {types.length === 0 ? (
        <p className="text-sm text-muted-foreground">There are no connections yet.</p>
      ) : (
        <>
          {/*
            Each checkbox has a hidden input, fixed in place, which would otherwise stretch the page: the list contains
            them. A scroll that reaches its end stops there.
          */}
          <ul aria-label="Types shown" className="-mx-1 max-h-[min(18rem,50dvh)] overflow-y-auto overscroll-contain px-1 contain-paint">
            {types.map((type) => (
              <Type key={type} type={type} count={counts.get(type)!} />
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
  const counts = useMemo(() => countsOf(edges), [edges]);
  return (
    <Tooltip content="Connections" side="bottom">
      <Trigger counts={counts} className="relative" />
    </Tooltip>
  );
}
