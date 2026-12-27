import { Button, useToast } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import type { LayerId } from "@strata/core";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation, useNavigate, useNavigationType, useParams, NavigationType } from "react-router";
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
import { broughtIntoView, createUi, EditorContext, resting, useEditor } from "./canvas/ui.ts";
import { EditorToolbar } from "./EditorToolbar.tsx";
import { KeysDialog } from "./KeysDialog.tsx";
import { hiddenTypes } from "./hiddenTypes.ts";
import { nameOf } from "./actions.ts";
import { ArrangeBar } from "./arrange/ArrangeBar.tsx";
import { keptViewport } from "./arrange/preview.ts";
import { createMemory, graphFor, leftBehind, pathOfLayer, selectionOf, stillThere, targetOf, viewOf } from "./layer.ts";
import type { Memory } from "./layer.ts";
import { isExpected, proposals, proposedOf, useKeptProposal, useProposal } from "./proposals.ts";
import { LostAlert } from "./LostAlert.tsx";
import { closeOffer, closeRefusal, losses, reportLoss, say } from "./notices.ts";
import { focusDrawn } from "./canvas/focus.ts";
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
  // An offer is about what is on screen: it goes with the layer as with the model.
  useEffect(() => closeOffer, [store, layer]);

  if (gone) return <NoModel id={id} notice={lost?.messages.join(" ")} />;

  return (
    <EditorContext value={{ store, ui, modelId: id, layer, memory, hidden: hiddenTypes(id) }}>
      <ReactFlowProvider>
        <KeptSteps>
          <Workspace store={store} />
        </KeptSteps>
      </ReactFlowProvider>
    </EditorContext>
  );
}

interface KeeperProps {
  step: string;
  keep: (step: string) => void;
  children: ReactNode;
}

/**
 * Keeps a step as it is left, so that nothing is written by the clicks made in it. A class, as this alone is called
 * before the page is changed for the next step, with the old canvas and the panel's scroll still there.
 */
class Keeper extends Component<KeeperProps> {
  override getSnapshotBeforeUpdate(before: KeeperProps) {
    if (before.step !== this.props.step) before.keep(before.step);
    return null;
  }
  // React asks for it beside the one above.
  override componentDidUpdate() {}
  // The model is left.
  override componentWillUnmount() {
    this.props.keep(this.props.step);
  }
  override render() {
    return this.props.children;
  }
}

function KeptSteps({ children }: { children: ReactNode }) {
  const { store, ui, layer, memory } = useEditor();
  const flow = useReactFlow();
  const { key } = useLocation();

  function keep(step: string): void {
    const { looking, listing, full, details, scrolled, sought } = ui.getState();
    const { selection } = store.getState();
    memory.keepStep(step, {
      layer,
      selection,
      looking,
      listing,
      full,
      details,
      sought: sought?.among === selection.edges ? sought.edge : null,
      scrolled,
      viewport: memory.drawn() === layer ? keptViewport(ui.getState().arranging, flow) : memory.stepOf(step)?.viewport,
    });
  }

  return (
    <Keeper step={key} keep={keep}>
      {children}
    </Keeper>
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
  const { key } = useLocation();
  // Once for each step that comes to such an address.
  const told = useRef<string>(undefined);
  const said = useRef<{ close: () => void }>(undefined);

  useEffect(() => {
    if (gone || asked === null || layer === asked || told.current === key) return;
    told.current = key;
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
  }, [id, asked, layer, gone, key, store, memory, navigate, toast]);
  // Come back to later, the same address is news again.
  useEffect(() => {
    if (layer === asked) told.current = undefined;
  }, [layer, asked]);

  return layer;
}

/**
 * On coming to another layer, however that happened, nothing is left in hand and nothing selected but what was asked
 * for, or the node that was come up from. Coming back or forward to a step, it is as that step was left.
 */
function useArrival(): void {
  const { store, ui, modelId, layer, memory, hidden } = useEditor();
  const flow = useReactFlow();
  const commands = useCommands();
  const { key } = useLocation();
  const how = useNavigationType();
  const before = useRef<{ layer: LayerId; key: string }>(undefined);
  useLayoutEffect(() => {
    memory.stand(layer);
    const from = before.current;
    before.current = { layer, key };
    const moved = from !== undefined && from.key !== key;
    const stayed = from !== undefined && from.layer === layer;
    // Within a layer, only Back and Forward change anything here: what goes elsewhere in it sees to that itself.
    if (stayed && !(moved && how === NavigationType.Pop)) return;
    // A move in hand, by a key still held, would be dropped with the rest. Another layer's canvas saves its own.
    if (stayed) commands.settle();
    const { graph } = store.getState();
    const step = from === undefined || moved ? memory.stepOf(key) : undefined;
    // Not one kept of a layer that has gone since.
    const left = step?.layer === layer ? step : undefined;
    // With nothing inside, there is only what is said of the node to see. A layer that is only proposed has no panel.
    const empty =
      layer !== null && graph.nodes.has(layer) && ![...graph.nodes.values()].some(({ parentId }) => parentId === layer);
    // The first layer to be come to, by its address.
    if (from === undefined && !left) {
      if (empty) ui.setState({ details: true, arrived: true });
      return;
    }
    const types = hidden.getState().types;
    const shown = left && stillThere(viewOf(graph, layer, types), left);
    const proposed = proposedOf(graph, proposals.getState()[modelId.toLowerCase()]);
    const asked = memory.takeAsked(layer);
    // What was come up from is selected on the way up, which Back and Forward are not.
    const come = from && how !== NavigationType.Pop ? leftBehind(graph, from.layer, layer, proposed) : undefined;
    const target = shown ? targetOf(shown.selection) : (asked ?? come);
    // Back or Forward within a layer ends a preview, of which resting() below lets go. The view goes back here, and on
    // to the step's own where it has one.
    const { arranging } = ui.getState();
    if (stayed && arranging) void flow.setViewport(arranging.before.viewport);
    if (left?.viewport) {
      memory.keepViewport(layer, left.viewport);
      if (stayed) void flow.setViewport(left.viewport);
    }
    // A step's view is its own, and nothing is brought into it.
    memory.toShow(left?.viewport ? undefined : target);
    memory.toFocus(target);
    // At once to the new canvas, until there is a card to take it: whatever had it belongs to the layer that was left.
    // Not from a field, nor when the layer was taken away: what is being typed there must go nowhere.
    // The sink has the keyboard when what was being typed in has gone, and keeps it.
    const typing = document.activeElement?.matches("input, textarea, [data-key-sink]");
    const { connecting, movingInto, searching } = ui.getState();
    const choosing = connecting !== null || movingInto !== null || searching !== null;
    if (choosing) {
      // Something was being chosen, and what is typed on was meant for that.
      document.querySelector<HTMLElement>("[data-key-sink]")?.focus({ preventScroll: true });
    } else if (!typing && from && (from.layer === null || graphFor(graph, proposed, from.layer).nodes.has(from.layer))) {
      document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
    }
    // The chat stays with the person from layer to layer.
    const { tab, chatFocus, aboutLeftOut } = ui.getState();
    const details = left ? left.details : empty;
    const listing = shown?.listing ?? null;
    const looking = shown?.looking ?? null;
    const arrived = details || target !== undefined || listing !== null || looking !== null;
    const sought = shown?.sought ? { edge: shown.sought, among: shown.selection.edges, focus: false } : null;
    // The panel of a step come back to is scrolled as it was left, not to the row.
    if (sought) broughtIntoView.add(sought);
    ui.setState({
      ...resting(),
      ...{ tab, chatFocus, aboutLeftOut },
      ...{ details, listing, looking, arrived, asLeft: left !== undefined },
      sought,
      scrolled: left?.scrolled ?? null,
      full: left?.full ?? null,
      restored: left ?? null,
    });
    store.getState().select(shown ? shown.selection : selectionOf(target));
    // A card that is already drawn takes the keyboard now, as it will not be drawn again. Not from a field or a
    // picker, where the next key is meant as text and would be a command on a card.
    if (stayed && target && (typing || choosing || focusDrawn(store.getState().graph, layer, types, target))) {
      memory.toFocus(undefined);
    }
  }, [store, ui, modelId, layer, memory, hidden, flow, commands, key, how]);

  // Until the person does anything, the view of a step that was come back to stays as it was left.
  const asLeft = useStore(ui, (state) => state.asLeft);
  useEffect(() => {
    if (!asLeft) return;
    const release = () => ui.setState({ asLeft: false });
    const events = ["pointerdown", "keydown", "wheel"] as const;
    for (const event of events) window.addEventListener(event, release, { capture: true, passive: true });
    return () => {
      for (const event of events) window.removeEventListener(event, release, { capture: true });
    };
  }, [ui, asLeft]);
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
          <ArrangeBar />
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
