import { Button, useToast } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import type { LayerId } from "@strata/core";
import { ReactFlowProvider } from "@xyflow/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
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
import { LayerNotes } from "./canvas/LayerNotes.tsx";
import { MoveDialog } from "./canvas/MoveDialog.tsx";
import { loadLabelFont } from "./canvas/labels.ts";
import { createUi, EditorContext, resting, useEditor } from "./canvas/ui.ts";
import { EditorToolbar } from "./EditorToolbar.tsx";
import { KeysDialog } from "./KeysDialog.tsx";
import { hiddenTypes } from "./hiddenTypes.ts";
import { nameOf } from "./actions.ts";
import { createMemory, graphFor, leftBehind, pathOfLayer, selectionOf } from "./layer.ts";
import type { Memory } from "./layer.ts";
import { isExpected, proposals, proposedOf, useKeptProposal, useProposal } from "./proposals.ts";
import { LostAlert } from "./LostAlert.tsx";
import { closeRefusal, losses, reportLoss, say } from "./notices.ts";
import { PropertiesPanel } from "./panel/PropertiesPanel.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { findEditor, openEditor } from "./editors.ts";
import type { EditorStore } from "./store.ts";

export function EditorPage() {
  const { id = "", node } = useParams();
  const editor = useLoad(
    useCallback(async () => {
      const open = findEditor(id);
      if (!open) {
        // The font names are measured in comes along, so that they are placed once. Without it they still are.
        const [model] = await Promise.all([api.getModel(id), loadLabelFont().catch(() => {})]);
        // A new history: nothing can bring back a type that the model has no connection of, so it is not one to hide.
        hiddenTypes(model.id).getState().keep(new Set(model.edges.map(({ type }) => type)));
        const opened: EditorStore = openEditor(model, api, (message, ofATry) => {
          if (ofATry) say(id, message);
          // By the model's own id: the address may spell it in capitals, and another visit not.
          else reportLoss(model.id, opened.getState().graph.name, message);
        });
        return opened;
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
  return <Editor key={id} id={id} asked={node?.toLowerCase() ?? null} store={editor.data} />;
}

/** In place of a model that the server does not give. It says that the trash has it only once the trash says so. */
function NoModel({ id, notice }: { id: string; notice?: string }) {
  const trash = useLoad(api.listTrash);
  const trashed = trash.data?.some((model) => model.id === id.toLowerCase());
  // Only once the model is known to be gone for good is there nothing left to have a view of. One in the trash may be
  // restored, and one that the trash could not be asked about may be in it.
  useEffect(() => {
    if (trashed === false) hiddenTypes(id).getState().showAll();
  }, [id, trashed]);
  if (trash.loading && !trash.data) return <Loading />;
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

function Editor({ id, asked, store }: { id: string; asked: LayerId; store: EditorStore }) {
  const name = useStore(store, (state) => state.graph.name);
  const gone = useStore(store, (state) => state.gone);
  const lost = useStore(losses, (all) => all[id.toLowerCase()]);
  const [ui] = useState(createUi);
  const [memory] = useState(createMemory);
  useKeptProposal(id, store);
  const layer = useStandingLayer(id, asked, store, memory);
  // A model that has gone gives up the title as well.
  useTitle(gone ? undefined : name);
  useEffect(() => store.watch(), [store]);
  useEffect(() => store.onTry(closeRefusal), [store]);

  if (gone) return <NoModel id={id} notice={lost?.messages.join(" ")} />;

  return (
    <EditorContext value={{ store, ui, modelId: id, layer, memory, hidden: hiddenTypes(id) }}>
      <ReactFlowProvider>
        <Workspace store={store} />
      </ReactFlowProvider>
    </EditorContext>
  );
}

/** The layer on screen. When the one in the address is not there, goes to what is, and says so. */
function useStandingLayer(id: string, asked: LayerId, store: EditorStore, memory: Memory): LayerId {
  // A layer may be one that only the proposal has, and after a reload the proposal takes a moment to be had.
  const proposal = useProposal(id);
  const heard = useStore(proposals, (all) => id.toLowerCase() in all);
  const layer = useStore(store, (state) =>
    asked !== null && !heard && isExpected(id) && !state.graph.nodes.has(asked)
      ? asked
      : memory.standingLayer(state.graph, asked, proposedOf(state.graph, proposal)),
  );
  const gone = useStore(store, (state) => state.gone);
  const navigate = useNavigate();
  const toast = useToast();
  // Once for each address.
  const told = useRef<string>(undefined);
  const said = useRef<{ close: () => void }>(undefined);

  useEffect(() => {
    if (gone || asked === null || layer === asked || told.current === asked) return;
    told.current = asked;
    const real = store.getState().graph;
    const graph = graphFor(real, proposedOf(real, proposals.getState()[id.toLowerCase()]), layer);
    const lost = memory.lostName(asked);
    // One such message at a time: going back through several such addresses is one piece of news.
    said.current?.close();
    said.current = toast.show({
      title: lost ? `“${lost}” is no longer there` : "There is no such node",
      description: `Showing ${layer === null ? "the top of the model" : nameOf(graph.nodes.get(layer))}.`,
    });
    void navigate(pathOfLayer(id, layer), { replace: true });
  }, [id, asked, layer, gone, store, memory, navigate, toast]);
  // Come back to later, the same address is news again.
  useEffect(() => {
    if (layer === asked) told.current = undefined;
  }, [layer, asked]);

  return layer;
}

/**
 * On coming to another layer, however that happened, nothing is left in hand and nothing selected but what was asked
 * for, or the node that was come up from.
 */
function useArrival(): void {
  const { store, ui, modelId, layer, memory } = useEditor();
  const before = useRef(layer);
  useLayoutEffect(() => {
    memory.stand(layer);
    const from = before.current;
    const { graph } = store.getState();
    // With nothing inside, there is only what is said of the node to see. A layer that is only proposed has no panel.
    const empty =
      layer !== null && graph.nodes.has(layer) && ![...graph.nodes.values()].some(({ parentId }) => parentId === layer);
    // The first layer to be come to, by its address.
    if (from === layer) {
      if (empty) ui.setState({ details: true, arrived: true });
      return;
    }
    before.current = layer;
    const proposed = proposedOf(graph, proposals.getState()[modelId.toLowerCase()]);
    const target = memory.takeAsked(layer) ?? leftBehind(graph, from, layer, proposed);
    memory.toShow(target);
    memory.toFocus(target);
    // At once to the new canvas, until there is a card to take it: whatever had it belongs to the layer that was left.
    // Not from a field, nor when the layer was taken away: what is being typed there must go nowhere.
    // The sink has the keyboard when what was being typed in has gone, and keeps it.
    const typing = document.activeElement?.matches("input, textarea, [data-key-sink]");
    const { connecting, movingInto, searching } = ui.getState();
    if (connecting !== null || movingInto !== null || searching !== null) {
      // Something was being chosen, and what is typed on was meant for that.
      document.querySelector<HTMLElement>("[data-key-sink]")?.focus({ preventScroll: true });
    } else if (!typing && (from === null || graphFor(graph, proposed, from).nodes.has(from))) {
      document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
    }
    // The chat stays with the person from layer to layer.
    const { tab, chatFocus, aboutLeftOut } = ui.getState();
    const arrived = empty || target !== undefined;
    ui.setState({ ...resting(), tab, chatFocus, aboutLeftOut, details: empty, arrived });
    store.getState().select(selectionOf(target));
  }, [store, ui, modelId, layer, memory]);
}

function Workspace({ store }: { store: EditorStore }) {
  const { layer, modelId, store: editor } = useEditor();
  useArrival();
  const commands = useCommands();
  const heard = useStore(proposals, (all) => modelId.toLowerCase() in all);
  const real = useStore(editor, (state) => layer === null || state.graph.nodes.has(layer));
  // A canvas opens at what it has to show, so it waits for the proposal that the layer is in.
  const waiting = !real && !heard && isExpected(modelId);
  return (
    <>
      <EditorToolbar commands={commands} />
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1">
          {/*
            What lies over the top of the canvas rather than pushing it down, one under the other. Before the canvas,
            for the Tab key to come to it first. What is in view is kept clear of it: see coveredTop.
          */}
          <div data-over-canvas className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col items-start">
            <LostAlert modelId={modelId.toLowerCase()} />
            <LayerNotes />
          </div>
          {/* Each layer has a canvas of its own. */}
          {waiting ? <Loading /> : <Canvas key={layer ?? ""} />}
        </div>
        <PropertiesPanel store={store} />
      </div>
      {/* Where the keyboard goes when what was being typed in is taken away. */}
      <div data-key-sink data-no-letters tabIndex={-1} className="sr-only" />
      <ConnectDialog commands={commands} />
      <MoveDialog commands={commands} />
      <DeleteDialog commands={commands} />
      <SearchDialog commands={commands} />
      <KeysDialog />
    </>
  );
}
