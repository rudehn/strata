import { Dialog } from "@rudehn/ui";
import { useLayoutEffect, useRef } from "react";
import { useStore } from "zustand";
import { nameOf } from "../actions.ts";
import type { Commands } from "./commands.ts";
import { returnFocus, sinkKeys } from "./focus.ts";
import { NodePicker } from "./NodePicker.tsx";
import { useEditor } from "./ui.ts";

/** "Connect to...": picks the other end of a new connection. */
export function ConnectDialog({ commands }: { commands: Commands }) {
  const { store, ui } = useEditor();
  const from = useStore(ui, (state) => state.connecting);
  const graph = useStore(store, (state) => state.graph);
  const field = useRef<HTMLInputElement>(null);
  // Whether the person closed it. Taken away instead, it leaves the keyboard where it is put.
  const answered = useRef(false);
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
  const close = () => {
    answered.current = true;
    ui.setState({ connecting: null });
  };

  return (
    <Dialog
      open
      onOpenChange={close}
      title="Connect to…"
      description={`A connection from ${nameOf(source)}.`}
      initialFocus={field}
      finalFocus={() => {
        const back = answered.current;
        answered.current = false;
        return back && returnFocus(document.querySelector<HTMLElement>(`.react-flow__node[data-id="${source.id}"]`));
      }}
    >
      <NodePicker
        field={field}
        source={source.id}
        onPick={(target) => {
          // The top of the model is not offered, so there is always a node.
          if (target !== null) commands.connect(source.id, target);
          close();
        }}
      />
    </Dialog>
  );
}
