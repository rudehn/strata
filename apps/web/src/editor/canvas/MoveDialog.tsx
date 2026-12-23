import { Dialog } from "@rudehn/ui";
import { useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { nameOf, withContents } from "../actions.ts";
import type { Commands } from "./commands.ts";
import { focusTarget, returnFocus, sinkKeys } from "./focus.ts";
import { NodePicker } from "./NodePicker.tsx";
import { useEditor } from "./ui.ts";

/** "Move into...": picks what the nodes are to be in. */
export function MoveDialog({ commands }: { commands: Commands }) {
  const { store, ui, layer } = useEditor();
  const asked = useStore(ui, (state) => state.movingInto);
  const graph = useStore(store, (state) => state.graph);
  const field = useRef<HTMLInputElement>(null);
  // Where the keyboard goes once the person has closed it. Taken away instead, it leaves the keyboard where it is put.
  const after = useRef<{ node: string | undefined }>(undefined);
  // Those still in this layer: others may delete or move them while the question is open.
  const ids = asked?.filter((id) => graph.nodes.get(id)?.parentId === layer) ?? [];
  const [first] = ids;
  // With none left there is nothing to ask about. See ConnectDialog.
  const lost = asked !== null && first === undefined;
  useLayoutEffect(() => {
    if (!lost) return;
    sinkKeys();
    ui.setState({ movingInto: null });
  }, [lost, ui]);
  if (first === undefined) return null;
  const moved = withContents(graph, ids);
  const what = ids.length === 1 ? nameOf(graph.nodes.get(first)) : `${ids.length} nodes`;
  const close = () => ui.setState({ movingInto: null });

  return (
    <Dialog
      open
      onOpenChange={() => {
        after.current = { node: first };
        close();
      }}
      title="Move into…"
      description={`Moving ${what}.`}
      initialFocus={field}
      finalFocus={() => {
        const to = after.current;
        after.current = undefined;
        return to ? returnFocus(focusTarget(to.node)) : false;
      }}
    >
      <NodePicker
        field={field}
        top={layer !== null}
        // Not into themselves, nor where they already are.
        exclude={(node) => node.id === layer || moved.has(node.id)}
        onPick={(target) => {
          close();
          after.current = { node: commands.moveTo(ids, target) ?? first };
        }}
      />
    </Dialog>
  );
}
