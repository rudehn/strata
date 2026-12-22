import { Alert, Button, PageHeader } from "@rudehn/ui";
import { DEFAULT_NODE_SIZE } from "@strata/core";
import type { Conflict } from "@strata/core";
import { useCallback, useEffect } from "react";
import { useParams } from "react-router";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { api } from "../api/client.ts";
import { findEditor, openEditor } from "../editor/store.ts";
import type { EditorStore, SaveState } from "../editor/store.ts";
import { LoadError } from "../lib/LoadError.tsx";
import { Loading } from "../lib/Loading.tsx";
import { Missing } from "../lib/Missing.tsx";
import { randomId } from "../lib/randomId.ts";
import { useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";

// What an editor last had to say about each model. It may say it after its page has been left.
const notices = createStore<Partial<Record<string, string>>>()(() => ({}));
const say = (id: string, message: string | undefined) => notices.setState({ [id]: message });

const SAVE_STATES: Record<SaveState, string> = {
  saved: "Saved",
  saving: "Saving",
  offline: "Offline - changes will be saved when you reconnect",
};

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

/** Stands where the canvas will: enough of an editor to try saving and undo. */
export function ModelPage() {
  const { id = "" } = useParams();
  const editor = useLoad(
    useCallback(async () => {
      const open = findEditor(id);
      if (!open) return openEditor(await api.getModel(id), api, (message) => say(id, message));
      void open.getState().refresh();
      return open;
    }, [id]),
  );

  if (editor.error?.status === 404) return <NoModel />;
  if (editor.error) {
    return <LoadError error={editor.error} retrying={editor.loading} onRetry={() => void editor.reload()} />;
  }
  if (!editor.data) return <Loading />;
  return <Editor id={id} store={editor.data} />;
}

function NoModel({ description = "It may have been deleted, or the address may be wrong." }) {
  return <Missing title="There is no such model" description={description} />;
}

function Editor({ id, store }: { id: string; store: EditorStore }) {
  const { graph, saveState, canUndo, canRedo, gone, edit, undo, redo } = useStore(store);
  const notice = useStore(notices, (all) => all[id]);
  useTitle(graph.name);
  useEffect(() => store.watch(), [store]);

  if (gone) return <NoModel description={notice} />;

  function addNode() {
    const node = { id: randomId(), parentId: null, type: "service", name: "New node", description: "" };
    edit("Add node", [{ op: "addNode", node: { ...node, ...DEFAULT_NODE_SIZE, properties: {}, x: 0, y: 0 } }]);
  }

  async function reverse(change: () => Promise<Conflict[]>) {
    say(id, undefined);
    const conflicts = await change();
    if (conflicts.length > 0) say(id, "Nothing was changed, because the model has been edited there since.");
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={graph.name} description={graph.description || undefined} />
      {notice && (
        <Alert variant="destructive" className="max-w-none">
          {notice}
        </Alert>
      )}
      <p className="text-sm text-muted-foreground">
        {count(graph.nodes.size, "node")}, {count(graph.edges.size, "connection")}. <span role="status">{SAVE_STATES[saveState]}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={addNode}>Add node</Button>
        <Button disabled={!canUndo} onClick={() => void reverse(undo)}>
          Undo
        </Button>
        <Button disabled={!canRedo} onClick={() => void reverse(redo)}>
          Redo
        </Button>
      </div>
    </div>
  );
}
