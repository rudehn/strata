import { Button, Dialog, DialogClose } from "@rudehn/ui";
import { LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import { useStore } from "zustand";
import { deletionOf } from "../actions.ts";
import type { Deletion } from "../actions.ts";
import { viewOf } from "../layer.ts";
import type { Commands } from "./commands.ts";
import { focusAfter, focusTarget, returnFocus } from "./focus.ts";
import { useEditor } from "./ui.ts";
import { useReactFlow } from "@xyflow/react";

/** Asks before a deletion that takes more than what is selected. */
export function DeleteDialog({ commands }: { commands: Commands }) {
  const { store, ui, layer, hidden } = useEditor();
  const asking = useStore(ui, (state) => state.asking);
  // Worked out from the model as it is now, so that the question stays true while it is open.
  const graph = useStore(store, (state) => state.graph);
  const selection = useStore(store, (state) => state.selection);
  const unseen = useStore(hidden, (state) => state.types);
  const deletion = asking ? deletionOf(graph, selection, viewOf(graph, layer, unseen).lines, unseen) : undefined;
  // What was last asked, still to be read while the dialog closes.
  const [shown, setShown] = useState<Deletion>();
  if (deletion && deletion.question !== shown?.question) setShown(deletion);
  // The node the keyboard goes back to.
  const next = useRef<string>(undefined);
  const flow = useReactFlow();
  // While the model is read again, to check that the question is still the right one.
  const [checking, setChecking] = useState(false);
  const close = () => ui.setState({ asking: false });
  // Gone meanwhile, there is nothing left to ask about.
  if (asking && !deletion) close();

  const question = deletion?.question ?? shown?.question ?? "";
  const what = deletion?.what ?? shown?.what;
  const rest = question.slice(question.indexOf("? ") + 2);

  async function confirm() {
    if (checking) return;
    const asked = deletion?.question;
    setChecking(true);
    await store.getState().refresh();
    setChecking(false);
    const { graph, selection } = store.getState();
    const { types } = hidden.getState();
    const now = deletionOf(graph, selection, viewOf(graph, layer, types).lines, types);
    if (!now || !ui.getState().asking) return;
    // More, or less, would go than was said: the new question is on screen to be answered.
    if (now.question !== asked) return;
    next.current = focusAfter(
      graph,
      now.operations.flatMap((operation) => (operation.op === "removeNode" ? [operation.id] : [])),
      flow.getNodes(),
    );
    close();
    commands.remove(now);
  }

  return (
    <Dialog
      open={deletion !== undefined}
      onOpenChange={(open) => {
        if (open) return;
        next.current = undefined;
        close();
      }}
      title={`Delete ${what}?`}
      description={question ? rest : undefined}
      finalFocus={() => returnFocus(focusTarget(next.current ?? selection.nodes.values().next().value))}
      footer={
        <>
          <DialogClose>Cancel</DialogClose>
          <Button variant="destructive" autoFocus aria-busy={checking} aria-disabled={checking} onClick={() => void confirm()}>
            {checking && <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
            Delete
          </Button>
        </>
      }
    />
  );
}
