import { Combobox } from "@base-ui/react/combobox";
import { Dialog, Field, Input } from "@rudehn/ui";
import type { GraphNode } from "@strata/core";
import { useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { nameOf } from "../actions.ts";
import { bothOutside, viewOf } from "../layer.ts";
import type { Commands } from "./commands.ts";
import { returnFocus, sinkKeys } from "./focus.ts";
import { useEditor } from "./ui.ts";

function Option({ node }: { node: GraphNode }) {
  return (
    <span className="flex w-full min-w-0 items-center gap-2">
      <span className="truncate">{nameOf(node)}</span>
      {/* The name says which node it is, so a long type is what gives way. */}
      <span className="ml-auto max-w-1/3 shrink-0 truncate text-xs text-muted-foreground">{node.type}</span>
    </span>
  );
}

/** "Connect to...": picks the other end of a new connection. */
export function ConnectDialog({ commands }: { commands: Commands }) {
  const { store, ui, layer } = useEditor();
  const from = useStore(ui, (state) => state.connecting);
  const graph = useStore(store, (state) => state.graph);
  const field = useRef<HTMLInputElement>(null);
  const source = from === null ? undefined : graph.nodes.get(from);
  // Taken away under the person typing, as when someone else deletes its node. The dialog is already out of the
  // document when this runs, so it cannot say for itself that it had the keyboard.
  const lost = from !== null && !source;
  useLayoutEffect(() => {
    if (!lost) return;
    sinkKeys();
    ui.setState({ connecting: null });
  }, [lost, ui]);
  if (!source) return null;
  const view = viewOf(graph, layer);
  const nodes = [...view.nodes, ...view.standIns]
    .filter(({ id }) => id === source.id || !bothOutside(graph, layer, source.id, id))
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const close = () => ui.setState({ connecting: null });

  return (
    <Dialog
      open
      onOpenChange={close}
      title="Connect to…"
      description={`A connection from ${nameOf(source)}.`}
      initialFocus={field}
      finalFocus={() => returnFocus(document.querySelector<HTMLElement>(`.react-flow__node[data-id="${source.id}"]`))}
    >
      {/* The list is part of the dialog, not a popup over it, so that it covers nothing that says what it is for. */}
      <Combobox.Root<GraphNode>
        inline
        open
        autoHighlight
        items={nodes}
        itemToStringLabel={nameOf}
        onValueChange={(node) => {
          if (!node) return;
          commands.connect(source.id, node.id);
          close();
        }}
      >
        <Field label="Node" className="max-w-none">
          <Combobox.Input ref={field} placeholder="Search by name" render={<Input />} />
        </Field>
        <div className="mt-2 h-60 overflow-y-auto rounded-md border border-border">
          <Combobox.Empty className="px-3 py-2 text-sm text-muted-foreground empty:hidden">
            No node has that name.
          </Combobox.Empty>
          <Combobox.List aria-label="Nodes" className="p-1 empty:p-0">
            {(node: GraphNode) => (
              <Combobox.Item
                key={node.id}
                value={node}
                className="flex min-h-9 cursor-pointer items-center rounded-sm px-2 text-sm data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-11"
              >
                <Option node={node} />
              </Combobox.Item>
            )}
          </Combobox.List>
        </div>
      </Combobox.Root>
    </Dialog>
  );
}
