import { cn } from "@rudehn/ui";
import { LIMITS } from "@strata/core";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { Plus } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { nameOf, renameNode } from "../actions.ts";
import { useDraft } from "../panel/useDraft.ts";
import { SIDES } from "./elements.ts";
import { useArrivalFocus, useKeptKeys } from "./focus.ts";
import { CardSign } from "./ProposedCard.tsx";
import type { CardNode } from "./elements.ts";
import { useEditor } from "./ui.ts";

interface NameFieldProps {
  name: string;
  /** Saves the name. @returns why it cannot be, or null. */
  rename: (name: string) => string | null;
  /** @param byKey Whether a key ended it, and the focus is to stay on the node. */
  onDone: (byKey: boolean) => void;
}

function NameField({ name, rename, onDone }: NameFieldProps) {
  const done = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  // The name as it was when the typing began: it may change elsewhere while the field is open.
  const [initial] = useState(name);
  const draft = useDraft({
    stored: initial,
    what: `The new name of ${initial.trim() || "a node"}`,
    pause: false,
    oneLine: true,
    // Left as it was, the field has nothing to say, and must not undo a rename made elsewhere.
    parse: (text) => ({ save: () => (text === initial ? null : rename(text)) }),
  });
  useKeptKeys(field);
  // Once only, or each redraw would select everything again under the typing.
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);

  function finish(byKey: boolean) {
    if (done.current) return;
    done.current = true;
    onDone(byKey);
  }
  return (
    <input
      {...draft.props}
      aria-label="Name"
      className="nodrag nopan -mx-1 w-[calc(100%+0.5rem)] min-w-0 rounded-sm bg-background px-1 text-sm font-medium text-foreground outline-2 outline-ring pointer-coarse:text-base"
      maxLength={LIMITS.name}
      ref={field}
      onBlur={() => {
        draft.props.onBlur();
        finish(false);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // An Enter that only accepts a composed character is not the end of the name.
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Enter") draft.commit();
        else draft.discard();
        finish(true);
      }}
    />
  );
}

/** A node: its name, its type when it has one, and how much is in it. */
export const NodeCard = memo(function NodeCard({ id, data, selected }: NodeProps<CardNode>) {
  const { store, ui } = useEditor();
  // Its own node only, so that editing one redraws no other.
  const node = useStore(store, (state) => state.graph.nodes.get(id));
  const naming = useStore(ui, (state) => state.naming === id);
  const target = useStore(ui, (state) => state.target === id);
  const card = useRef<HTMLDivElement>(null);
  useArrivalFocus(card, (target) => "node" in target && target.node === id);
  if (!node) return null;
  const { mark } = data;
  const removed = mark === "removed";

  function rename(name: string): string | null {
    if (!store.getState().graph.nodes.has(id)) return "It has been deleted.";
    renameNode(store, id, name);
    return null;
  }

  function done(byKey: boolean) {
    ui.setState({ naming: null });
    if (byKey) card.current?.closest<HTMLElement>(".react-flow__node")?.focus({ preventScroll: true });
  }

  return (
    <>
      <div
        ref={card}
        title={naming ? undefined : node.name}
        className={cn(
          "strata-card flex size-full flex-col justify-center rounded-lg border border-border bg-card px-3 text-card-foreground shadow-sm",
          selected && "border-ring ring-2 ring-ring/35",
          target && "strata-target border-ring ring-2 ring-ring",
          removed && "bg-background text-muted-foreground shadow-none",
        )}
      >
        {naming ? (
          <NameField name={node.name} rename={rename} onDone={done} />
        ) : (
          <span
            className={cn(
              "line-clamp-2 text-sm leading-[1.125rem] font-medium wrap-anywhere",
              !node.name.trim() && "text-muted-foreground italic",
              removed && "line-through",
            )}
          >
            {node.name.trim() ? node.name : nameOf(node)}
          </span>
        )}
        {(node.type || data.inside || data.proposedInside) && (
          <span className="flex gap-2 text-xs leading-4 text-muted-foreground">
            {node.type && <span className="truncate">{node.type}</span>}
            {data.inside && (
              // A click on it is heard by the canvas, which is one listener rather than one for every card. To hit, it is
              // larger than it looks, enough also where a large layer opens at three quarters, and too far out to be read
              // it is not there to be hit at all.
              <button
                type="button"
                data-open-inside
                title="Open"
                className="relative -my-px -mr-1.5 ml-auto shrink-0 cursor-pointer rounded-sm border border-border px-1.5 leading-4 after:absolute after:top-1/2 after:left-1/2 after:h-8 after:w-full after:min-w-8 after:-translate-x-1/2 after:-translate-y-1/2 hover:bg-secondary-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:after:h-15 pointer-coarse:after:min-w-15 in-data-far:pointer-events-none"
              >
                {data.inside} inside
              </button>
            )}
            {/* As that one, dashed as all that is only proposed is, and with its plus. */}
            {data.proposedInside && (
              <button
                type="button"
                data-open-inside
                aria-label={`Open ${nameOf(node)}, ${data.proposedInside} inside, proposed`}
                title="Open"
                className="relative -my-px -mr-1.5 ml-auto flex shrink-0 cursor-pointer items-center gap-0.5 rounded-sm border border-dashed border-primary-text pr-1.5 pl-1 leading-4 after:absolute after:top-1/2 after:left-1/2 after:h-8 after:w-full after:min-w-8 after:-translate-x-1/2 after:-translate-y-1/2 hover:bg-secondary-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:after:h-15 pointer-coarse:after:min-w-15 in-data-far:pointer-events-none"
              >
                <Plus aria-hidden="true" className="size-3 text-primary-text" />
                {data.proposedInside} inside
              </button>
            )}
          </span>
        )}
      </div>
      {mark && <CardSign sign={mark === "moved" && data.out ? "out" : mark} />}
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} />
      ))}
    </>
  );
});
