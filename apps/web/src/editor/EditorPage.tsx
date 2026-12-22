import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router";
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
import { createUi, EditorContext } from "./canvas/ui.ts";
import { EditorToolbar } from "./EditorToolbar.tsx";
import { notices, say } from "./notices.ts";
import { PropertiesPanel } from "./panel/PropertiesPanel.tsx";
import { findEditor, openEditor } from "./store.ts";
import type { EditorStore } from "./store.ts";

export function EditorPage() {
  const { id = "" } = useParams();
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

  if (editor.error?.status === 404) return <NoModel />;
  if (editor.error) {
    return <LoadError error={editor.error} retrying={editor.loading} onRetry={() => void editor.reload()} />;
  }
  if (!editor.data) return <Loading />;
  return <Editor key={id} id={id} store={editor.data} />;
}

function NoModel({ description = "It may have been deleted, or the address may be wrong." }) {
  return (
    <div className="px-4 py-8 sm:px-6">
      <Missing title="There is no such model" description={description} />
    </div>
  );
}

function Editor({ id, store }: { id: string; store: EditorStore }) {
  const name = useStore(store, (state) => state.graph.name);
  const gone = useStore(store, (state) => state.gone);
  const notice = useStore(notices, (all) => all[id]);
  const [ui] = useState(createUi);
  useTitle(name);
  useEffect(() => store.watch(), [store]);

  if (gone) return <NoModel description={notice?.message} />;

  return (
    <EditorContext value={{ store, ui }}>
      <ReactFlowProvider>
        <Workspace store={store} />
      </ReactFlowProvider>
    </EditorContext>
  );
}

function Workspace({ store }: { store: EditorStore }) {
  const commands = useCommands();
  return (
    <>
      <EditorToolbar commands={commands} />
      <div className="flex min-h-0 flex-1">
        <Canvas />
        <PropertiesPanel store={store} />
      </div>
      {/* Where the keyboard goes when what was being typed in is taken away. */}
      <div data-key-sink data-no-letters tabIndex={-1} className="sr-only" />
      <ConnectDialog commands={commands} />
      <DeleteDialog commands={commands} />
    </>
  );
}
