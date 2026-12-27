import { Button, cn, Toolbar, Tooltip, TooltipProvider } from "@rudehn/ui";
import { Check, CloudAlert, CloudOff, LoaderCircle, Maximize, MessageSquare, Network, PanelRight, Plus, Redo2, Search, Undo2 } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { useStore } from "zustand";
import { usePhone } from "../lib/phone.ts";
import { Mark } from "../shell/Mark.tsx";
import { cannotArrange } from "./arrange/preview.ts";
import { Breadcrumbs } from "./Breadcrumbs.tsx";
import type { Commands } from "./canvas/commands.ts";
import { ConnectionTypes } from "./ConnectionTypes.tsx";
import { useEditor } from "./canvas/ui.ts";
import { useChatSettings } from "./chatSettings.ts";
import { ariaShortcuts, shortcut } from "./keys.ts";
import { useProposal } from "./proposals.ts";
import type { SaveState } from "./store.ts";

const SAVE_STATES: Record<SaveState, { text: string; rest?: string; icon: typeof Check }> = {
  saved: { text: "Saved", icon: Check },
  saving: { text: "Saving", icon: LoaderCircle },
  offline: { text: "Offline", rest: " - changes will be saved when you reconnect", icon: CloudOff },
  blocked: {
    text: "Not saved",
    rest: " - the server is refusing changes. Keep this tab open so that they are not lost",
    icon: CloudAlert,
  },
};

/** The model's name, whether it is saved, and what can be done to it. */
export function EditorToolbar({ commands }: { commands: Commands }) {
  const { store, ui, layer, modelId } = useEditor();
  // A layer that only the proposal has is for looking at.
  const proposed = useStore(store, (state) => layer !== null && !state.graph.nodes.has(layer));
  const details = useStore(ui, (state) => state.details);
  const chat = useChatSettings();
  const proposal = useProposal(modelId);
  const waiting = proposal !== null;
  const arranging = useStore(ui, (state) => state.arranging !== null);
  // There is nowhere to show the chat during a preview on a phone, where the panel is put away.
  const noChat = usePhone() && arranging;
  // Looked into only when the nodes change, as it goes through them all and the store changes far more often.
  const nodes = useStore(store, (state) => state.graph.nodes);
  const cannot = useMemo(() => cannotArrange({ nodes }, layer, proposal), [nodes, layer, proposal]);
  // Once it is on, the button is what ends it, whatever has happened to the layer since.
  const whyNot = arranging ? null : cannot;
  const chatName = waiting ? "Chat, a proposal is waiting" : "Chat";
  const saveState = useStore(store, (state) => state.saveState);
  const canUndo = useStore(store, (state) => state.canUndo);
  const canRedo = useStore(store, (state) => state.canRedo);
  const { text, rest, icon: Icon } = SAVE_STATES[saveState];

  /** Goes into the panel, or puts away the model's details if they are all it shows. */
  function toggleDetails() {
    // During a preview nothing comes to the panel or leaves it.
    if (arranging) return;
    const { nodes, edges } = store.getState().selection;
    if (ui.getState().tab !== "chat" && details && nodes.size + edges.size === 0) ui.setState({ details: false });
    else commands.editDetails();
  }

  /** Goes to the chat, or closes it if it shows, and the panel with it. */
  function toggleChat() {
    if (noChat) return;
    if (ui.getState().tab !== "chat") return void commands.ask();
    // During a preview the selection is kept as it was.
    if (arranging) return void ui.setState({ tab: "details" });
    ui.setState({ tab: "details", details: false, listing: null, looking: null });
    store.getState().select({ nodes: new Set(), edges: new Set() });
  }

  // A phone has no room for the name beside the buttons, so they go on a row of their own.
  return (
    <div className="flex flex-wrap items-center gap-x-4 border-b border-border bg-card px-4 py-2 max-sm:gap-x-2 max-sm:gap-y-0 max-sm:px-3 max-sm:pt-0.5 max-sm:pb-px sm:px-6">
      {/* On a phone this bar is the only one, so the way home is here. */}
      <Link
        to="/"
        aria-label="Strata, home"
        // Easier to hit than it looks: the area around it is its own, up to the buttons below.
        className="relative shrink-0 rounded-md after:absolute after:-right-2 after:-left-3 after:-top-1.5 after:bottom-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:hidden"
      >
        <Mark />
      </Link>
      <div className="flex min-w-0 flex-1 items-center gap-x-3 max-sm:min-h-8 max-sm:justify-between max-sm:pl-2 sm:flex-wrap">
        <Breadcrumbs commands={commands} />
        <p
          role="status"
          className={cn(
            "flex max-w-full items-center gap-1 text-xs text-muted-foreground max-sm:shrink-0",
            (saveState === "offline" || saveState === "blocked") && "text-warning-text",
          )}
        >
          <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", saveState === "saving" && "animate-spin motion-reduce:animate-none")} />
          <span>
            {text}
            {/* No room to say it on a phone, where it is still read out. */}
            {rest && <span className="max-sm:sr-only">{rest}</span>}
          </span>
        </p>
      </div>
      <TooltipProvider>
        {/* On a phone the bar's border is right under the buttons, so their focus ring is drawn inside them. */}
        {/* One row on a phone, however narrow: with a chat there is one button more, and they give way to each other. */}
        <Toolbar label="Editing" className="shrink-0 gap-1 max-sm:w-full max-sm:flex-nowrap max-sm:justify-between max-sm:gap-0 max-sm:*:min-w-0 max-sm:*:focus-visible:-outline-offset-2">
          <Tooltip content="Add node" shortcut={shortcut("addNode")} side="bottom">
            {/* With the chat's button beside it, a narrow window has no room for the words. */}
            <Button variant="outline" size="sm" aria-disabled={proposed || arranging} onClick={commands.addAtCentre} className={cn("max-sm:aspect-square max-sm:px-0", chat && "max-md:aspect-square max-md:px-0")}>
              <Plus aria-hidden="true" />
              <span className={cn("max-sm:sr-only", chat && "max-md:sr-only")}>Add node</span>
            </Button>
          </Tooltip>
          <Tooltip content="Search" shortcut={shortcut("search")} side="bottom">
            <Button variant="ghost" size="icon" aria-label="Search" onClick={commands.search}>
              <Search aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content="Undo" shortcut={shortcut("undo")} side="bottom">
            <Button variant="ghost" size="icon" aria-label="Undo" aria-disabled={!canUndo || arranging} onClick={() => canUndo && void commands.undo()}>
              <Undo2 aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content="Redo" shortcut={shortcut("redo")} side="bottom">
            <Button variant="ghost" size="icon" aria-label="Redo" aria-disabled={!canRedo || arranging} onClick={() => canRedo && void commands.redo()}>
              <Redo2 aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content={whyNot ?? "Arrange"} shortcut={whyNot ? undefined : shortcut("arrange")} side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Arrange"
              aria-keyshortcuts={ariaShortcuts("arrange")}
              aria-pressed={arranging}
              aria-disabled={whyNot !== null}
              className="aria-pressed:[--button-fill:var(--secondary-hover)]"
              onClick={commands.arrange}
            >
              <Network aria-hidden="true" />
            </Button>
          </Tooltip>
          <ConnectionTypes />
          <Tooltip content="Zoom to fit" shortcut={shortcut("fit")} side="bottom">
            <Button variant="ghost" size="icon" aria-label="Zoom to fit" onClick={commands.fit}>
              <Maximize aria-hidden="true" />
            </Button>
          </Tooltip>
          {chat && (
            <Tooltip content={chatName} shortcut={shortcut("ask")} side="bottom">
              <Button variant="ghost" size="icon" aria-label={chatName} aria-disabled={noChat} className="relative" onClick={toggleChat}>
                <MessageSquare aria-hidden="true" />
                {/* A dot where there was none, on the corner of the sign. */}
                {waiting && (
                  <span
                    data-waiting
                    aria-hidden="true"
                    className="absolute top-1/2 left-1/2 size-2.5 -translate-y-3 translate-x-1 rounded-full bg-primary ring-2 ring-card"
                  />
                )}
              </Button>
            </Tooltip>
          )}
          <Tooltip content="Edit details" shortcut={shortcut("details")} side="bottom">
            <Button variant="ghost" size="icon" aria-label="Details" aria-disabled={proposed || arranging} onClick={toggleDetails}>
              <PanelRight aria-hidden="true" />
            </Button>
          </Tooltip>
        </Toolbar>
      </TooltipProvider>
    </div>
  );
}
