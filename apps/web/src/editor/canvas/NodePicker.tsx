// The list to choose a node from, with where each one is.
import { Combobox } from "@base-ui/react/combobox";
import { Field, Input } from "@rudehn/ui";
import type { GraphNode, LayerId } from "@strata/core";
import { useLayoutEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import { useStore } from "zustand";
import { marksOf } from "./lookalikes.ts";
import { choicesOf, matching } from "./matching.ts";
import { useEditor } from "./ui.ts";

const SHOWN = 50;
const TOP = "Top of the model";

interface Item {
  layer: LayerId;
  name: string;
  place?: string;
  type?: string;
  /** What tells it from another that looks the same. */
  mark?: string;
}

interface NodePickerProps {
  exclude?: (node: GraphNode) => boolean;
  /** Whether the top of the model is offered, ahead of the nodes. */
  top?: boolean;
  /** The node being connected from, which is marked where another looks like it. */
  source?: string;
  onPick: (layer: LayerId) => void;
  field?: RefObject<HTMLInputElement | null>;
}

/** What is listed, with the one in hand where it was: a change made elsewhere must not move what is being chosen. */
function keptInPlace(before: readonly Item[], now: Item[], held: LayerId | undefined): Item[] {
  const was = before.findIndex(({ layer }) => layer === held);
  const is = now.findIndex(({ layer }) => layer === held);
  if (was < 0 || is < 0) return now;
  const kept = now.toSpliced(is, 1);
  kept.splice(was, 0, now[is]!);
  return kept;
}

/** Worked out as it is typed rather than after, so that Enter never takes what matched an earlier text. */
function useListed(
  { exclude, top, source }: Pick<NodePickerProps, "exclude" | "top" | "source">,
  text: string,
  held: LayerId | undefined,
) {
  const { store } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const choices = useMemo(() => choicesOf(graph), [graph]);
  const [listed, setListed] = useState({
    choices,
    text: "",
    items: [] as Item[],
    more: 0,
    marks: new Map() as ReadonlyMap<string, string>,
    fresh: true,
    dropped: false,
  });
  if (listed.fresh || listed.choices !== choices || listed.text !== text) {
    const { found, total } = matching(choices, text, exclude, SHOWN);
    // Among all that may be chosen, so that a node keeps its mark whatever is typed. Once for a model.
    const marks =
      listed.fresh || listed.choices !== choices
        ? marksOf(graph, exclude ? choices.filter(({ node }) => !exclude(node)) : choices, source)
        : listed.marks;
    const items: Item[] = found.map(({ node, name, place }) => ({
      layer: node.id,
      name,
      place,
      type: node.type,
      mark: marks.get(node.id),
    }));
    if (top && TOP.toLowerCase().includes(text.trim().toLowerCase())) items.unshift({ layer: null, name: TOP });
    const changedElsewhere = !listed.fresh && listed.text === text;
    const has = (list: readonly Item[]) => list.some(({ layer }) => layer === held);
    setListed({
      choices,
      text,
      items: changedElsewhere ? keptInPlace(listed.items, items, held) : items,
      more: total - found.length,
      marks,
      fresh: false,
      dropped: changedElsewhere && has(listed.items) && !has(items),
    });
  }
  // The highlight holds a place in the list, which another node would now be in. An empty list for one drawing, which
  // is never seen, lets go of it: the person then says which, by typing or by an arrow.
  useLayoutEffect(() => {
    // Once the list has seen itself empty, and before anything is painted.
    if (listed.dropped) queueMicrotask(() => setListed((now) => ({ ...now, dropped: false })));
  }, [listed.dropped]);
  return { items: listed.dropped ? [] : listed.items, more: listed.more };
}

export function NodePicker({ exclude, top, source, onPick, field }: NodePickerProps) {
  const [text, setText] = useState("");
  const [held, setHeld] = useState<LayerId>();
  // In the drawing that first shows it, so that no letter typed on after the shortcut is lost.
  useLayoutEffect(() => field?.current?.focus(), [field]);
  const { items, more } = useListed({ exclude, top, source }, text, held);
  return (
    // The list is part of the dialog, not a popup over it, so that it covers nothing that says what it is for.
    <Combobox.Root<Item>
      inline
      open
      autoHighlight
      onItemHighlighted={(item) => setHeld(item?.layer)}
      items={items}
      // What is listed is what was found.
      filter={null}
      inputValue={text}
      onInputValueChange={setText}
      isItemEqualToValue={(a, b) => a.layer === b.layer}
      onValueChange={(item) => item && onPick(item.layer)}
    >
      <Field label="Node" className="max-w-none">
        <Combobox.Input ref={field} placeholder="Search by name" autoComplete="off" render={<Input />} />
      </Field>
      {/* Of one height, so that the field stays where it is. In a short window it takes what the rest leaves. */}
      <div className="mt-2 h-[clamp(5rem,100dvh-17rem,20rem)] scroll-py-1 overflow-y-auto rounded-md border border-border">
        <Combobox.Empty className="px-3 py-2 text-sm text-muted-foreground empty:hidden">No node matches.</Combobox.Empty>
        <Combobox.List aria-label="Nodes" className="p-1 empty:p-0">
          {(item: Item) => (
            <Combobox.Item
              key={item.layer ?? ""}
              value={item}
              className="flex min-h-9 cursor-pointer items-center rounded-sm px-2 py-1.5 text-sm data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-11"
            >
              <span className="flex w-full min-w-0 flex-col">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="min-w-0 wrap-anywhere">{item.name}</span>{" "}
                  {/* The name says which node it is, so a long type is what gives way. */}
                  {item.type && <span className="ml-auto max-w-1/3 shrink-0 truncate text-xs text-muted-foreground">{item.type}</span>}
                </span>{" "}
                {/* The space keeps the words apart for whoever reads the text rather than sees it. */}
                {item.place && <span className="text-xs wrap-anywhere text-muted-foreground">{item.place}</span>}
                {/* A line of its own, so that it is not broken apart where the way there is long. */}
                {item.mark && <span className="text-xs font-medium wrap-anywhere"> {item.mark}</span>}
              </span>
            </Combobox.Item>
          )}
        </Combobox.List>
      </div>
      {/* Always there, or a screen reader would not hear what it comes to say. */}
      <p role="status" className="mt-2 min-h-4 text-xs text-muted-foreground">
        {more > 0 && `${SHOWN} listed, ${more} more. Type more to narrow them down.`}
      </p>
    </Combobox.Root>
  );
}
