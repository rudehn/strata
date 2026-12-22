import { Combobox, Dialog, Field } from "@rudehn/ui";
import type { GraphNode } from "@strata/core";
import { useRef } from "react";
import { useStore } from "zustand";
import { nameOf } from "../actions.ts";
import type { Commands } from "./commands.ts";
import { shown } from "./elements.ts";
import { typeStyle } from "./typeStyles.ts";
import { useEditor } from "./ui.ts";

function Option({ node }: { node: GraphNode }) {
  const { icon: Icon, color } = typeStyle(node.type);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon aria-hidden="true" className="size-4 shrink-0" style={{ color: `var(${color})` }} />
      <span className="truncate">{nameOf(node)}</span>
      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{node.type}</span>
    </span>
  );
}

/** "Connect to...": picks the other end of a new connection. */
export function ConnectDialog({ commands }: { commands: Commands }) {
  const { store, ui } = useEditor();
  const from = useStore(ui, (state) => state.connecting);
  const graph = useStore(store, (state) => state.graph);
  const field = useRef<HTMLInputElement>(null);
  const source = from === null ? undefined : graph.nodes.get(from);
  if (!source) return null;
  const nodes = shown(graph).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const close = () => ui.setState({ connecting: null });

  return (
    <Dialog
      open
      onOpenChange={close}
      title="Connect to…"
      description={`A connection from ${nameOf(source)}.`}
      initialFocus={field}
      finalFocus={() => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${source.id}"]`) ?? true}
    >
      <Field label="Node">
        <Combobox<GraphNode>
          ref={field}
          items={nodes}
          itemToString={nameOf}
          itemKey={(node) => node.id}
          renderItem={(node) => <Option node={node} />}
          placeholder="Search by name"
          listLabel="Nodes"
          emptyMessage="No node has that name."
          onValueChange={(node) => {
            if (!node) return;
            commands.connect(source.id, node.id);
            close();
          }}
        />
      </Field>
    </Dialog>
  );
}
