// What the layer does not draw, said at the top left of the canvas: connections of the open node itself, which belong to
// the layer above, and the types that are hidden.
import { Button } from "@rudehn/ui";
import { useStore } from "zustand";
import { nameOf } from "../actions.ts";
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

const NOTE = "pointer-events-auto max-w-full rounded-md border border-border bg-card text-xs text-muted-foreground";

export function LayerNotes() {
  const { store, layer, hidden } = useEditor();
  const commands = useCommands();
  const graph = useStore(store, (state) => state.graph);
  const unseen = useStore(hidden, (state) => state.types);
  const own = viewOf(graph, layer, unseen).own.length;
  // In the order of the "Connections" list. A type the model has no connection of hides nothing.
  const off = [...ranksOf(graph.edges).keys()].filter((type) => unseen.has(type));
  if (own === 0 && off.length === 0) return null;

  function showAll(): void {
    hidden.getState().showAll();
    // The button goes with its note, and the keyboard would go nowhere.
    document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
  }

  return (
    <div data-layer-notes className="flex max-w-full flex-col items-start gap-1 p-2">
      {off.length > 0 && (
        <div className={`${NOTE} flex items-center gap-2 py-0.5 pr-0.5 pl-2`}>
          <span className="min-w-0 wrap-anywhere">{listed(off)} hidden</span>
          <Button variant="ghost" size="sm" className="shrink-0 pointer-coarse:min-h-11" onClick={showAll}>
            Show all
          </Button>
        </div>
      )}
      {own > 0 && (
        <button
          type="button"
          data-own-note
          onClick={() => commands.list("own")}
          className={`${NOTE} min-h-7 cursor-pointer px-2 py-1 text-left wrap-anywhere hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11`}
        >
          {own} {own === 1 ? "connection" : "connections"} of {nameOf(graph.nodes.get(layer!))} itself{" "}
          {own === 1 ? "is" : "are"} not shown here
        </button>
      )}
    </div>
  );
}
