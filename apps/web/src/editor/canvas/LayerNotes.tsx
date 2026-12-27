// What is to be known of what the canvas shows, said at the top left of it: that it is a preview, and what the layer does
// not draw, which is the connections of the open node itself, which belong to the layer above, and the hidden types.
import { Button, cn } from "@rudehn/ui";
import { ChevronRight, Eye, Plus } from "lucide-react";
import { useStore } from "zustand";
import { nameOf } from "../actions.ts";
import { LAYOUTS } from "../arrange/layouts.ts";
import { viewOf } from "../layer.ts";
import { ranksOf } from "../ranks.ts";
import { typeName } from "../typeName.ts";
import { useEditor } from "./ui.ts";
import { useCommands } from "./commands.ts";

// How many hidden types are named before the rest are counted.
const NAMED = 2;

/** "wi-fi", "wi-fi and cable", or "wi-fi, cable and 12 more". */
function listed(types: readonly string[]): string {
  const names = types.slice(0, NAMED).map((type) => typeName(type, "no type"));
  const rest = types.length - names.length;
  return rest > 0 ? `${names.join(", ")} and ${rest} more` : names.join(" and ");
}

// The notes are one height, and on a touch screen a finger's with the border.
const NOTE =
  "pointer-events-auto flex min-h-7 max-w-full items-center rounded-md border border-border bg-card pl-2 text-xs text-muted-foreground pointer-coarse:min-h-11.5";

export function LayerNotes() {
  const { store, ui, layer, hidden } = useEditor();
  const kind = useStore(ui, (state) => state.arranging?.kind);
  // Nothing is listed during a preview, and the note of the open node's own connections looks it.
  const previewing = kind !== undefined;
  const layout = LAYOUTS.find((each) => each.kind === kind);
  const proposed = useStore(store, (state) => layer !== null && !state.graph.nodes.has(layer));
  const commands = useCommands();
  const graph = useStore(store, (state) => state.graph);
  const unseen = useStore(hidden, (state) => state.types);
  const own = viewOf(graph, layer, unseen).own.length;
  // In the order of the "Connections" list. A type the model has no connection of hides nothing.
  const off = [...ranksOf(graph.edges).keys()].filter((type) => unseen.has(type));
  const noted = own > 0 || off.length > 0 || proposed;

  function showAll(): void {
    hidden.getState().showAll();
    // The button goes with its note, and the keyboard would go nowhere.
    document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
  }

  return (
    <>
      {/* There before there is anything to say, or it would not be announced. */}
      <div aria-live="polite" aria-atomic="true" className={layout ? cn("max-w-full px-2 pt-2", !noted && "pb-2") : "sr-only"}>
        {layout && (
          <p data-preview-note className={`${NOTE} gap-2 border-dashed border-primary-text pr-2`}>
            <Eye aria-hidden="true" className="size-3.5 shrink-0 text-primary-text" />
            <span className="min-w-0 wrap-anywhere">
              Preview - nothing is saved yet<span className="sr-only">: {layout.name}</span>
            </span>
          </p>
        )}
      </div>
      {noted && (
        <div data-layer-notes className={cn("flex max-w-full flex-col items-start gap-1 p-2", layout && "pt-1")}>
          {proposed && (
            <p role="status" data-proposed-note className={`${NOTE} gap-2 border-dashed border-primary-text pr-2`}>
              <Plus aria-hidden="true" className="size-3.5 shrink-0 text-primary-text" />
              <span className="min-w-0 wrap-anywhere">Proposed - accept it to edit</span>
            </p>
          )}
          {off.length > 0 && (
            <div className={`${NOTE} gap-2 pr-0.5`}>
              <span className="min-w-0 wrap-anywhere">{listed(off)} hidden</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 min-h-0 shrink-0 px-2 text-xs font-normal pointer-coarse:text-xs pointer-coarse:h-11 pointer-coarse:min-h-11"
                onClick={showAll}
              >
                Show all
              </Button>
            </div>
          )}
          {own > 0 && (
            <button
              type="button"
              data-own-note
              // Not `disabled`, which would take the keyboard off it.
              aria-disabled={previewing || undefined}
              onClick={() => commands.list("own")}
              className={`${NOTE} cursor-pointer gap-1 pr-1 text-left not-aria-disabled:hover:text-foreground not-aria-disabled:hover:underline focus-visible:outline-2 focus-visible:outline-ring aria-disabled:cursor-default aria-disabled:opacity-50`}
            >
              <span className="min-w-0 wrap-anywhere">
                {own} {own === 1 ? "connection" : "connections"} of {nameOf(graph.nodes.get(layer!))} itself{" "}
                {own === 1 ? "is" : "are"} not shown here
              </span>
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
            </button>
          )}
        </div>
      )}
    </>
  );
}
