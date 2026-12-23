import { Combobox } from "@base-ui/react/combobox";
import { Dialog, Field, Input } from "@rudehn/ui";
import { asText, pathTo, searchGraph } from "@strata/core";
import type { Found, Graph, GraphNode } from "@strata/core";
import { ArrowRight, Square } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { useStore } from "zustand";
import { nameOf } from "./actions.ts";
import type { Commands } from "./canvas/commands.ts";
import { focusTarget, returnFocus } from "./canvas/focus.ts";
import { useEditor } from "./canvas/ui.ts";
import { excerpt } from "./excerpt.ts";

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

// How many containers there is room to name: the nearest, which tell the most.
const CONTAINERS = 2;

/** The names of what a node is in, from the top down. */
function containersOf(graph: Graph, node: GraphNode): string {
  const names = pathTo(graph, node.parentId).map(nameOf);
  return (names.length > CONTAINERS ? ["…", ...names.slice(-CONTAINERS)] : names).join(" / ");
}

const placeOf = (graph: Graph, node: GraphNode) =>
  node.parentId === null ? "at the top" : `in ${containersOf(graph, node)}`;

/** A line under the name of a result. */
function Line({ children }: { children: ReactNode }) {
  return <span className="truncate text-xs text-muted-foreground">{children}</span>;
}

/** What a result is, where it is, and what matched if that is not its name. */
function Result({ graph, found, query }: { graph: Graph; found: Found; query: string }) {
  const node = found.kind === "node" ? graph.nodes.get(found.id) : undefined;
  const edge = found.kind === "edge" ? graph.edges.get(found.id) : undefined;
  const thing = node ?? edge;
  if (!thing) return null;

  let ends = "";
  let where = "";
  if (node) where = placeOf(graph, node);
  else {
    const source = graph.nodes.get(edge!.sourceId)!;
    const target = graph.nodes.get(edge!.targetId)!;
    const together = source.parentId === target.parentId;
    const end = (each: GraphNode) => (together ? nameOf(each) : `${nameOf(each)} (${placeOf(graph, each)})`);
    ends = `${end(source)} to ${end(target)}`;
    if (together) where = placeOf(graph, source);
  }
  const name = node ? nameOf(node) : edge!.name.trim();
  const match = found.match;
  let matched: string | undefined;
  if (match?.field === "property") matched = `${match.key}: ${asText(thing.properties[match.key]!)}`;
  else if (match) matched = match.field === "type" ? `Type: ${thing.type}` : node!.description;
  const Icon = node ? Square : ArrowRight;

  return (
    <span className="flex w-full min-w-0 items-start gap-2">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate">
            <span className="sr-only">{node ? "Node" : "Connection"}: </span>
            {/* A connection without a name is known by its ends. */}
            {name ? <Marked text={name} query={query} /> : ends}
          </span>{" "}
          {/* A type that matched has a line of its own, where the match can be in view. */}
          {match?.field !== "type" && thing.type && (
            <span className="ml-auto max-w-1/3 shrink-0 truncate text-xs text-muted-foreground">{thing.type}</span>
          )}
        </span>{" "}
        {edge && name && <Line>{ends}</Line>} {where && <Line>{where}</Line>}{" "}
        {matched !== undefined && (
          <Line>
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

interface FinderProps {
  field: RefObject<HTMLInputElement | null>;
  onChoose: (found: Found) => void;
}

/** The field and what it finds. It is there only while the dialog is, so that each search starts empty. */
function Finder({ field, onChoose }: FinderProps) {
  const { store } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const [text, setText] = useState("");
  // Worked out as it is typed rather than after, so that Enter never takes a result of what was typed before.
  const { found, total } = useMemo(() => searchGraph(graph, text, SHOWN), [graph, text]);

  return (
    // The list is part of the dialog, not a popup over it.
    <Combobox.Root<Found>
      inline
      open
      autoHighlight
      items={found}
      // What is listed is what was found.
      filter={null}
      inputValue={text}
      onInputValueChange={setText}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(chosen) => chosen && onChoose(chosen)}
    >
      <Field label="Search the model" className="max-w-none">
        <Combobox.Input ref={field} render={<Input />} autoComplete="off" />
      </Field>
      {/* Of one height, so that the field stays where it is: on a phone, high enough to be clear of the keyboard. */}
      <div className="mt-2 h-[min(24rem,55dvh)] scroll-py-1 overflow-y-auto rounded-md border border-border max-sm:h-[65dvh]">
        {text.trim() === "" && (
          <p className="px-3 py-2 text-sm text-muted-foreground">
            Finds nodes and connections by their names, types, descriptions and properties.
          </p>
        )}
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
  // Kept while the dialog closes, when nothing is being searched any more.
  const [from, setFrom] = useState<Element | null>(null);
  if (searching && searching.from !== from) setFrom(searching.from);
  const field = useRef<HTMLInputElement>(null);
  const chosen = useRef(false);
  const close = () => ui.setState({ searching: null });

  function choose(found: Found): void {
    chosen.current = true;
    close();
    if (found.kind === "node") commands.showNode(found.id);
    else commands.showEdge(found.id);
  }

  /** Where the keyboard goes: to what was chosen, which takes it itself, or back to where it was. */
  function finalFocus(): boolean {
    if (chosen.current) {
      chosen.current = false;
      return false;
    }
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
      <Finder field={field} onChoose={choose} />
    </Dialog>
  );
}
