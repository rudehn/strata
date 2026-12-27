import { Combobox } from "@base-ui/react/combobox";
import { cn, Dialog, Field, Input } from "@rudehn/ui";
import { asText, searchGraph } from "@strata/core";
import type { Found, Graph } from "@strata/core";
import { ArrowRight, Box } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { useStore } from "zustand";
import { nameOf } from "./actions.ts";
import type { Commands } from "./canvas/commands.ts";
import { focusTarget, returnFocus, returnPastPreview } from "./canvas/focus.ts";
import { useEditor } from "./canvas/ui.ts";
import { excerpt } from "./excerpt.ts";
import { keptInPlace } from "./keptInPlace.ts";
import { whereIs } from "./layer.ts";
import { useLetGo } from "./useLetGo.ts";

const SHOWN = 50;

/** Text from the model on one line, with what matched marked and in view. */
function Marked({ text, query }: { text: string; query: string }) {
  return excerpt(text, query).map((part, index) =>
    part.hit ? (
      // Marked by weight and a line rather than a fill, which reads on every row and in both themes.
      <mark key={index} className="bg-transparent font-semibold text-foreground underline decoration-primary decoration-2 underline-offset-2">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

/** A line under the name of a result. It wraps unless told otherwise, so that none of a path is lost. */
function Line({ children, className = "wrap-anywhere" }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-xs text-muted-foreground", className)}>{children}</span>;
}

/** What a result is, where it is, and what matched if that is not its name. */
function Result({ graph, found, query }: { graph: Graph; found: Found; query: string }) {
  const node = found.kind === "node" ? graph.nodes.get(found.id) : undefined;
  const edge = found.kind === "edge" ? graph.edges.get(found.id) : undefined;
  const thing = node ?? edge;
  if (!thing) return null;

  const name = node ? nameOf(node) : edge!.name.trim();
  // A node is in one place. A connection has one at each end, with a line each; without a name it is headed by its
  // ends, and when both are in one place that place is said once.
  let heading: ReactNode;
  let places: string[];
  if (node) {
    heading = <Marked text={name} query={query} />;
    places = [whereIs(graph, node)];
  } else {
    const source = graph.nodes.get(edge!.sourceId)!;
    const target = graph.nodes.get(edge!.targetId)!;
    const together = !name && source.parentId === target.parentId;
    heading = name ? <Marked text={name} query={query} /> : `${nameOf(source)} to ${nameOf(target)}`;
    places = together
      ? [whereIs(graph, source)]
      : [`From ${nameOf(source)} ${whereIs(graph, source)}`, `To ${nameOf(target)} ${whereIs(graph, target)}`];
  }
  const match = found.match;
  let matched: string | undefined;
  if (match?.field === "property") matched = `${match.key}: ${asText(thing.properties[match.key]!)}`;
  else if (match) matched = match.field === "type" ? `Type: ${thing.type}` : node!.description;
  const Icon = node ? Box : ArrowRight;

  return (
    <span className="flex w-full min-w-0 items-start gap-2">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          {/* Ends are all there is to know an unnamed connection by, so they wrap rather than being cut. */}
          <span className={name ? "truncate" : "min-w-0 wrap-anywhere"}>
            <span className="sr-only">{node ? "Node" : "Connection"}: </span>
            {heading}
          </span>{" "}
          {/* A type that matched has a line of its own, where the match can be in view. */}
          {match?.field !== "type" && thing.type && (
            <span className="ml-auto max-w-1/3 shrink-0 truncate text-xs text-muted-foreground">{thing.type}</span>
          )}
        </span>{" "}
        {places.map((place, index) => (
          // The space keeps the words apart for whoever reads the text rather than sees it.
          <Line key={index}>{place} </Line>
        ))}
        {matched !== undefined && (
          <Line className="truncate">
            <Marked text={matched} query={query} />
          </Line>
        )}
      </span>
    </span>
  );
}

function said(text: string, listed: number, total: number): string {
  if (text.trim() === "") return "";
  if (total === 0) return "Nothing found";
  if (total === listed) return `${total} found`;
  return `${listed} listed, ${total - listed} more. Type more to narrow them down.`;
}

/** What is listed for the text as it is now. */
function useResults(graph: Graph, text: string, highlighted: string | undefined) {
  const [listed, setListed] = useState({ graph, text: "", found: [] as Found[], total: 0, dropped: false });
  // Worked out as it is typed rather than after, so that Enter never takes a result of what was typed before.
  if (listed.graph !== graph || listed.text !== text) {
    const { found, total } = searchGraph(graph, text, SHOWN);
    // Typing starts the list afresh. A change made elsewhere must not move what is about to be chosen.
    const kept = listed.text === text ? keptInPlace(listed.found, found, highlighted, ({ id }) => id) : undefined;
    setListed({ graph, text, found: kept?.items ?? found, total, dropped: kept?.lost ?? false });
  }
  useLetGo(listed.dropped, () => setListed((now) => ({ ...now, dropped: false })));
  return { found: listed.dropped ? [] : listed.found, total: listed.total };
}

interface FinderProps {
  field: RefObject<HTMLInputElement | null>;
  onChoose: (found: Found) => void;
}

/** The field and what it finds. It is there only while the dialog is, so that each search starts empty. */
function Finder({ field, onChoose }: FinderProps) {
  const { store } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const [text, setText] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const { found, total } = useResults(graph, text, highlighted);
  const hint = useId();
  // In the drawing that first shows it, so that no letter typed on after the shortcut is lost.
  useLayoutEffect(() => field.current?.focus(), [field]);

  return (
    // The list is part of the dialog, not a popup over it.
    <Combobox.Root<Found>
      inline
      open
      autoHighlight
      onItemHighlighted={(item) => setHighlighted(item?.id)}
      items={found}
      // What is listed is what was found.
      filter={null}
      inputValue={text}
      onInputValueChange={setText}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(chosen) => chosen && onChoose(chosen)}
    >
      <Field label="Search the model" className="max-w-none">
        <Combobox.Input ref={field} render={<Input />} autoComplete="off" aria-describedby={hint} />
      </Field>
      {/*
        Of one height, so that the field stays where it is: on a phone, high enough to be clear of the keyboard. In a
        short window it takes what the rest of the dialog, about 15rem, leaves.
      */}
      <div className="mt-2 h-[clamp(5rem,100dvh-15rem,24rem)] scroll-py-1 overflow-y-auto rounded-md border border-border max-sm:h-[clamp(5rem,100dvh-15rem,65dvh)]">
        {/* Still there to describe the field once it is out of sight. */}
        <p id={hint} className={cn("px-3 py-2 text-sm text-muted-foreground", text.trim() !== "" && "sr-only")}>
          Finds nodes and connections by their names, types, descriptions and properties.
        </p>
        <Combobox.List aria-label="Results" className="p-1 empty:p-0">
          {(item: Found) => (
            <Combobox.Item
              key={item.id}
              value={item}
              className="flex min-h-9 cursor-pointer items-center rounded-sm px-2 py-1.5 text-sm data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-11"
            >
              <Result graph={graph} found={item} query={text} />
            </Combobox.Item>
          )}
        </Combobox.List>
      </div>
      {/* Always there, or a screen reader would not hear what it comes to say. */}
      <p role="status" className="mt-2 min-h-4 text-xs text-muted-foreground">
        {said(text, found.length, total)}
      </p>
    </Combobox.Root>
  );
}

/** Search over the whole model. Choosing a result opens its layer, selects it and brings it into view. */
export function SearchDialog({ commands }: { commands: Commands }) {
  const { store, ui } = useEditor();
  const searching = useStore(ui, (state) => state.searching);
  // The last opening, kept while the dialog closes, when nothing is being searched any more. Each has a finder of its
  // own: one opened again before the last has faded out would otherwise still hold what was typed in that.
  const [opening, setOpening] = useState({ searching, count: 0 });
  if (searching && searching !== opening.searching) setOpening({ searching, count: opening.count + 1 });
  const from = opening.searching?.from;
  const field = useRef<HTMLInputElement>(null);
  const chosen = useRef(false);
  const close = () => ui.setState({ searching: null });

  function choose(found: Found): void {
    chosen.current = true;
    close();
    if (found.kind === "node") commands.showWhere(found.id);
    else commands.showEdge(found.id);
  }

  /** Where the keyboard goes: to what was chosen, which takes it itself, or back to where it was. */
  function finalFocus(): boolean {
    if (chosen.current) {
      chosen.current = false;
      // What was chosen has the keyboard now, whatever a preview that ended under this had.
      ui.setState({ outlived: null });
      return false;
    }
    const past = returnPastPreview(ui);
    if (past !== undefined) return past;
    if (from instanceof HTMLElement && from !== document.body && from.isConnected) return returnFocus(from);
    return returnFocus(focusTarget(store.getState().selection.nodes.values().next().value));
  }

  return (
    <Dialog
      open={searching !== null}
      onOpenChange={close}
      title="Search"
      initialFocus={field}
      finalFocus={finalFocus}
    >
      <Finder key={opening.count} field={field} onChoose={choose} />
    </Dialog>
  );
}
