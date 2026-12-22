import { cn } from "@rudehn/ui";
import { LIMITS } from "@strata/core";
import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { nameOf, renameNode } from "../actions.ts";
import { SIDES } from "./elements.ts";
import type { CardNode } from "./elements.ts";
import { typeStyle } from "./typeStyles.ts";
import { useEditor } from "./ui.ts";

interface NameFieldProps {
  name: string;
  /** @param byKey Whether a key ended it, and the focus is to stay on the node. */
  onDone: (name: string | undefined, byKey: boolean) => void;
}

function NameField({ name, onDone }: NameFieldProps) {
  const done = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  // The name as it was when the typing began: it may change elsewhere while the field is open.
  const [initial] = useState(name);
  // Once only, or each redraw would select everything again under the typing.
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);

  function finish(next: string | undefined, byKey: boolean) {
    if (done.current) return;
    done.current = true;
    // Left as it was, the field has nothing to say, and must not undo a rename made elsewhere.
    onDone(next === initial ? undefined : next, byKey);
  }
  return (
    <input
      aria-label="Name"
      className="nodrag nopan w-full min-w-0 rounded-sm bg-background px-1 text-sm font-medium text-foreground outline-2 outline-ring pointer-coarse:text-base"
      defaultValue={initial}
      maxLength={LIMITS.name}
      ref={field}
      onBlur={(event) => finish(event.currentTarget.value, false)}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // An Enter that only accepts a composed character is not the end of the name.
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        finish(event.key === "Enter" ? event.currentTarget.value : undefined, true);
      }}
    />
  );
}

/** A node: the icon and color of its type, its name and its type. */
export const NodeCard = memo(function NodeCard({ id, selected }: NodeProps<CardNode>) {
  const { store, ui } = useEditor();
  // Its own node only, so that editing one redraws no other.
  const node = useStore(store, (state) => state.graph.nodes.get(id));
  const naming = useStore(ui, (state) => state.naming === id);
  const target = useStore(ui, (state) => state.target === id);
  const card = useRef<HTMLDivElement>(null);
  if (!node) return null;
  const { icon: Icon, color } = typeStyle(node.type);

  function done(name: string | undefined, byKey: boolean) {
    ui.setState({ naming: null });
    if (name !== undefined) renameNode(store, id, name);
    if (byKey) card.current?.closest<HTMLElement>(".react-flow__node")?.focus({ preventScroll: true });
  }

  return (
    <>
      <div
        ref={card}
        title={naming ? undefined : node.name}
        className={cn(
          "strata-card flex size-full items-center gap-2.5 overflow-hidden rounded-lg border border-border bg-card px-2.5 text-card-foreground shadow-sm",
          selected && "border-ring ring-2 ring-ring/35 [.react-flow\\_\\_node:focus-visible_&]:ring-ring",
          target && "strata-target border-ring ring-2 ring-ring",
        )}
      >
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-md"
          style={{ color: `var(${color})`, background: `color-mix(in oklab, var(${color}) 13%, transparent)` }}
        >
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          {naming ? (
            <NameField name={node.name} onDone={done} />
          ) : (
            <span
              className={cn(
                "line-clamp-2 text-sm leading-[1.125rem] font-medium wrap-anywhere",
                !node.name.trim() && "text-muted-foreground italic",
              )}
            >
              {node.name.trim() ? node.name : nameOf(node)}
            </span>
          )}
          {node.type && <span className="truncate text-xs leading-4 text-muted-foreground">{node.type}</span>}
        </span>
      </div>
      {SIDES.map((side) => (
        <Handle key={side} id={side} type="source" position={side} />
      ))}
    </>
  );
});
