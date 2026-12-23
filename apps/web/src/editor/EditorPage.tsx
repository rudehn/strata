import { Button } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import type { LayerId } from "@strata/core";
import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useStore } from "zustand";
import { api } from "../api/client.ts";
import { LoadError } from "../lib/LoadError.tsx";
import { Loading } from "../lib/Loading.tsx";
import { Missing } from "../lib/Missing.tsx";
import { useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";
import { Canvas } from "./canvas/Canvas.tsx";
import { useCommands } from "./canvas/commands.ts";
import { ConnectDialog } from "./canvas/ConnectDialog.tsx";
import { DeleteDialog } from "./canvas/DeleteDialog.tsx";
import { loadLabelFont } from "./canvas/labels.ts";
import { createUi, EditorContext, resting, useEditor } from "./canvas/ui.ts";
import { EditorToolbar } from "./EditorToolbar.tsx";
import { createMemory, leftBehind, selectionOf } from "./layer.ts";
import { notices, say } from "./notices.ts";
import { PropertiesPanel } from "./panel/PropertiesPanel.tsx";
import { findEditor, openEditor } from "./store.ts";
import type { EditorStore } from "./store.ts";

export function EditorPage() {
  const { id = "", node } = useParams();
  const editor = useLoad(
    useCallback(async () => {
      const open = findEditor(id);
      if (!open) {
        // The font names are measured in comes along, so that they are placed once. Without it they still are.
        const [model] = await Promise.all([api.getModel(id), loadLabelFont().catch(() => {})]);
        return openEditor(model, api, (message) => say(id, message));
      }
      void open.getState().refresh();
      return open;
    }, [id]),
  );

  if (editor.error?.status === 404) return <NoModel id={id} />;
  if (editor.error) {
    return <LoadError error={editor.error} retrying={editor.loading} onRetry={() => void editor.reload()} />;
  }
  if (!editor.data) return <Loading />;
  return <Editor key={id} id={id} layer={node ?? null} store={editor.data} />;
}

/** In place of a model that the server does not give. It says that the trash has it only once the trash says so. */
function NoModel({ id, notice }: { id: string; notice?: string }) {
  const trash = useLoad(api.listTrash);
  if (trash.loading && !trash.data) return <Loading />;
  const trashed = trash.data?.some((model) => model.id === id.toLowerCase());
  return (
    <div className="px-4 py-8 sm:px-6">
      {trashed ? (
        <Missing
          title="This model is in the trash"
          description={`${notice ? `${notice} ` : ""}A deleted model can be restored for ${TRASH_DAYS}\u00a0days.`}
          action={<Button variant="primary" render={<Link to="/trash" />}>Open the trash</Button>}
        />
      ) : (
        <Missing title="There is no such model" description={notice ?? "It may have been deleted, or the address may be wrong."} />
      )}
    </div>
  );
}

function Editor({ id, layer, store }: { id: string; layer: LayerId; store: EditorStore }) {
  const name = useStore(store, (state) => state.graph.name);
  const gone = useStore(store, (state) => state.gone);
  const notice = useStore(notices, (all) => all[id]);
  const [ui] = useState(createUi);
  const [memory] = useState(createMemory);
  // A model that has gone gives up the title as well.
  useTitle(gone ? undefined : name);
  useEffect(() => store.watch(), [store]);

  if (gone) return <NoModel id={id} notice={notice?.message} />;

  return (
    <EditorContext value={{ store, ui, modelId: id, layer, memory }}>
      <ReactFlowProvider>
        <Workspace store={store} />
      </ReactFlowProvider>
    </EditorContext>
  );
}

/**
 * On coming to another layer, however that happened, nothing is left in hand and nothing selected but what was asked
 * for, or the node that was come up from.
 */
function useArrival(): void {
  const { store, ui, layer, memory } = useEditor();
  const before = useRef(layer);
  useLayoutEffect(() => {
    const from = before.current;
    if (from === layer) return;
    before.current = layer;
    const target = memory.takeAsked(layer) ?? leftBehind(store.getState().graph, from, layer);
    memory.toShow(target ?? null);
    ui.setState(resting());
    store.getState().select(selectionOf(target));
  }, [store, ui, layer, memory]);
}

function Workspace({ store }: { store: EditorStore }) {
  const { layer } = useEditor();
  useArrival();
  const commands = useCommands();
  return (
    <>
      <EditorToolbar commands={commands} />
      <div className="flex min-h-0 flex-1">
        {/* Each layer has a canvas of its own. */}
        <Canvas key={layer ?? ""} />
        <PropertiesPanel store={store} />
      </div>
      {/* Where the keyboard goes when what was being typed in is taken away. */}
      <div data-key-sink data-no-letters tabIndex={-1} className="sr-only" />
      <ConnectDialog commands={commands} />
      <DeleteDialog commands={commands} />
    </>
  );
}
