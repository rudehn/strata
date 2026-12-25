// The chat about the model that is open: the conversation, and the field that messages are written in.
import { Button, cn, Dialog, DialogClose } from "@rudehn/ui";
import { ArrowDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { nameOf } from "../editor/actions.ts";
import { useCommands } from "../editor/canvas/commands.ts";
import { isCoarse } from "../editor/canvas/useCoarsePointer.ts";
import { useEditor } from "../editor/canvas/ui.ts";
import { useChatSettings } from "../editor/chatSettings.ts";
import { graphFor } from "../editor/layer.ts";
import { proposedOf } from "../editor/proposals.ts";
import type { Selection } from "../editor/store.ts";
import { isMade } from "@strata/core";
import type { Graph } from "@strata/core";
import { unitsOf } from "./announce.ts";
import { openChat } from "./chatStore.ts";
import type { ChatState, NotDone, Said } from "./chatStore.ts";
import { Composer } from "./Composer.tsx";
import { useFollowing } from "./following.ts";
import { brokenText, eventText, LIMIT_REACHED, Messages, standing, turnsOf } from "./Messages.tsx";
import { toldBefore } from "./privacy.ts";
import { ProposalCard } from "./ProposalCard.tsx";
import { connectionName } from "./proposalWords.ts";
import { resolverOf } from "./resolve.ts";
import "./chat.css";

const NOT_DONE: Record<NotDone, string> = {
  held: "Your message was not sent, because your edits could not be saved yet.",
  lost: "Your message was not sent, because an edit was lost.",
  elsewhere: "That was not done, because another tab had gone on with the conversation.",
  unreachable: "The proposal was not accepted, because the server could not be reached.",
  changed: "The proposal was not accepted, because the model had changed what it sets.",
  again: "The proposal was not accepted, because the model had changed again since.",
  broken: "The proposal was not accepted, because it no longer fitted the model.",
  replaced: "Nothing was done, because another tab had changed the conversation.",
  gone: "The proposal was not accepted, because the model had been deleted.",
};

// What was opened or folded by hand stays so for as long as the chat lives, whether or not it is on screen.
const folded = new WeakMap<object, ReadonlyMap<string, boolean>>();

/** What is selected, as a message is told it. */
function chosenOf(graph: Graph, { nodes, edges }: Selection) {
  return [
    ...[...nodes].flatMap((id) => {
      const node = graph.nodes.get(id);
      return node ? [{ kind: "node" as const, id, name: nameOf(node) }] : [];
    }),
    ...[...edges].flatMap((id) =>
      graph.edges.has(id) ? [{ kind: "connection" as const, id, name: connectionName(graph, id) }] : [],
    ),
  ];
}

const listed = (chosen: { name: string }[]) =>
  chosen.length > 3
    ? `${chosen.slice(0, 2).map(({ name }) => name).join(", ")} and ${chosen.length - 2} more`
    : chosen.map(({ name }) => name).join(", ");

function tokensOf(messages: readonly Said[]) {
  let [read, written] = [0, 0];
  for (const { message } of messages) {
    read += message.tokens?.in ?? 0;
    written += message.tokens?.out ?? 0;
  }
  return read + written > 0 ? `Tokens used: ${read.toLocaleString("en")} in, ${written.toLocaleString("en")} out` : null;
}

/**
 * Says each new sentence and step of the answer under way, once. What was there when the chat was shown is not said
 * again.
 */
function Announcer({ messages, status, notDone }: Pick<ChatState, "messages" | "status" | "notDone">) {
  const turn = turnsOf(messages).at(-1);
  const units: string[] = [];
  let key = "";
  if (turn) {
    const { working, broken, startedAt } = standing(turn, status);
    key = `${turn.asked.message.id} ${startedAt}`;
    units.push(...unitsOf(turn.answer?.message.parts ?? [], !working));
    if (broken) units.push(brokenText(broken));
    if (turn.answer?.message.atLimit) units.push(LIMIT_REACHED);
  }
  // Where the new begins: all that is there at first, and all of another answer.
  const [from, setFrom] = useState({ key, count: units.length });
  if (from.key !== key) setFrom({ key, count: 0 });
  const said = from.key === key ? units.slice(from.count) : [];
  // What has become of proposals since the conversation was first there to be seen.
  const events = messages.flatMap((each) => each.events ?? []);
  const [before, setBefore] = useState(messages.length > 0 ? events.length : null);
  if (before === null && messages.length > 0) setBefore(events.length);
  if (before !== null && events.length < before) setBefore(events.length);
  return (
    <div role="log" aria-live="polite" className="sr-only">
      {said.map((unit, at) => (
        <p key={`${key} ${at}`}>{unit}</p>
      ))}
      {before !== null && events.slice(before).map((event, at) => <p key={`event ${at}`}>{eventText(event)}</p>)}
      {notDone && <p>{NOT_DONE[notDone]}</p>}
    </div>
  );
}

export function ChatPanel() {
  const { store, ui, modelId, layer } = useEditor();
  const [chat] = useState(() => openChat(modelId, store));
  const state = useStore(chat);
  const { messages, status, draft, notDone, notKept, proposal } = state;
  const settings = useChatSettings();
  // Said the first time, and again when it would go to someone else.
  const tell = settings && !toldBefore(settings.sentTo);
  const commands = useCommands();
  const graph = useStore(store, (all) => all.graph);
  const selection = useStore(store, (all) => all.selection);
  const leftOut = useStore(ui, (all) => all.aboutLeftOut === selection);
  const focus = useStore(ui, (all) => all.chatFocus);
  const field = useRef<HTMLTextAreaElement>(null);
  const resolve = useMemo(() => resolverOf(graph, proposal?.proposal ?? null), [graph, proposal]);
  // With what is proposed, which links name too.
  const seen = proposedOf(graph, proposal?.proposal);
  const [folds, setFolds] = useState(() => folded.get(chat) ?? new Map<string, boolean>());
  const { list, atEnd, onScroll, follow } = useFollowing(messages, notDone);

  // The editor may have been made anew since the chat was.
  useEffect(() => void openChat(modelId, store), [modelId, store]);

  useEffect(() => {
    if (!focus) return;
    field.current?.focus({ preventScroll: true });
    ui.setState({ chatFocus: false });
  }, [focus, ui]);

  const chosen = leftOut ? [] : chosenOf(graph, selection);
  const busy = status === "sending" || status === "answering";
  const saidByCard = (notDone === "changed" || notDone === "again") && proposal !== null;

  function note() {
    // The layer may be one that only the proposal has.
    const open = layer === null ? undefined : graphFor(graph, seen, layer).nodes.get(layer);
    return { layer: open ? { id: open.id, name: nameOf(open) } : null, selected: chosen, more: 0 };
  }

  function send(): void {
    follow();
    // On touch the on-screen keyboard goes away, to show what comes. The conversation takes the focus, as the page
    // would else, which the editor takes for the canvas.
    if (isCoarse()) list.current?.focus({ preventScroll: true });
    void chat.getState().send(draft, note());
  }

  /**
   * For a button that goes when pressed, which would leave the keyboard with the canvas. On touch the conversation, so
   * that no keyboard comes up.
   */
  function keepHere(): void {
    (isCoarse() ? list : field).current?.focus({ preventScroll: true });
  }

  /** While it is asked whether the open proposal may go. */
  const [asking, setAsking] = useState(false);
  // Where the question was asked from, and after it is agreed to, nowhere.
  const askedFrom = useRef<HTMLElement | null>(null);

  function startAnew(): void {
    askedFrom.current = null;
    setAsking(false);
    folded.delete(chat);
    setFolds(new Map());
    chat.getState().startAnew();
    follow();
    keepHere();
  }

  function wantAnew(): void {
    if (!proposal) return startAnew();
    askedFrom.current = document.activeElement as HTMLElement;
    setAsking(true);
  }

  const tokens = tokensOf(messages);
  // Something is said above the field, and the card has no need to say it too.
  const quiet = saidByCard && !notKept && status !== "elsewhere";
  const warned = (!!notDone && !quiet) || notKept || status === "elsewhere";
  const last = messages.at(-1)?.broken;
  // The conversation then offers a new one itself.
  const tooLong = typeof last === "object" && last.kind === "too-long";

  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm">
      {/*
        On a phone with a proposal, room is kept for a few lines of the answer. On the smallest screens the card comes
        first: there it is one line, and none while something else has to be said.
      */}
      <div
        className={cn(
          "relative flex min-h-10 flex-1 flex-col",
          proposal && "max-sm:min-h-8 max-sm:[@media(min-height:601px)]:min-h-20",
          proposal && warned && "max-sm:[@media(max-height:600px)]:min-h-0",
          proposal && "[@media(max-height:32rem)]:min-h-0",
        )}
      >
        <div
          ref={list}
          onScroll={onScroll}
          role="region"
          aria-label="Conversation"
          tabIndex={0}
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            proposal ? "max-sm:py-1" : "max-sm:py-2",
          )}
        >
          {/* Before the conversation, so that what shows at its end is the end of the answer. */}
          {tokens && <p className="text-xs text-muted-foreground">{tokens}</p>}
          {tell && (
            <p className="rounded-md border border-border p-3 text-muted-foreground wrap-anywhere">
              What the assistant reads of this model, and what you write, goes to {settings.sentTo}.
              {settings.keyed && " Asking uses the key's credit."}
            </p>
          )}
          {messages.length === 0 && (
            <p className="text-muted-foreground">
              Ask about this model, or tell the assistant what to change. It shows you what it would do, and nothing
              changes until you accept.
            </p>
          )}
          <Messages
            messages={messages}
            status={status}
            resolve={resolve}
            onGo={commands.goToThing}
            nameOf={(ref) => {
              const id = resolve("node", ref);
              return id === null ? undefined : nameOf(graphFor(graph, seen, id).nodes.get(id));
            }}
            folds={folds}
            onFold={(id, open) => {
              const next = new Map(folds).set(id, open);
              folded.set(chat, next);
              setFolds(next);
            }}
            onRetry={() => {
              keepHere();
              void chat.getState().retry();
            }}
            onGoOn={() => {
              keepHere();
              follow();
              void chat.getState().goOn();
            }}
            onStartAnew={wantAnew}
          />
        </div>
        {!atEnd && (
          <Button variant="outline" size="sm" className="absolute bottom-2 left-1/2 -translate-x-1/2 shadow-md" onClick={() => {
            follow();
            // The button goes, and the arrows are to scroll what it showed.
            list.current?.focus({ preventScroll: true });
          }}>
            <ArrowDown aria-hidden="true" />
            Newest
          </Button>
        )}
      </div>
      {/* Gives way before what is under it does, and scrolls as a whole only where even its buttons do not fit. */}
      <div data-slot="proposal" className="flex min-h-0 flex-col overflow-y-auto px-4 empty:hidden">
        {proposal ? (
          <ProposalCard
            open={proposal}
            graph={graph}
            status={status}
            again={notDone === "again"}
            layer={layer}
            onAccept={(anyway) => void chat.getState().accept(anyway)}
            onDiscard={() => chat.getState().discard()}
            onAskAgain={() => {
              follow();
              void chat.getState().askAgain(note());
            }}
            onOpenLayer={(to, ids) => commands.goTo(to, { proposed: ids })}
            onGo={commands.goToThing}
            onGone={keepHere}
          />
        ) : (
          status === "accepting" && (
            <p role="status" className="py-2 text-muted-foreground">
              Saving what you accepted...
            </p>
          )
        )}
      </div>
      {(notDone || notKept || status === "elsewhere") && (
        <div
          className={cn(
            "flex shrink-0 flex-col gap-1 border-t border-border px-4 pt-2 text-warning-text max-sm:pt-1 max-sm:text-xs",
            // The card says it, and a phone's sheet has no room to say it twice.
            quiet && "max-sm:sr-only",
          )}
        >
          {notDone && <p>{NOT_DONE[notDone]}</p>}
          {status === "elsewhere" && <p>Another tab is busy with this conversation.</p>}
          {notKept && <p>This conversation could not be kept in this browser, and will not survive a reload.</p>}
        </div>
      )}
      <Composer
        fieldRef={field}
        draft={draft}
        busy={busy}
        blocked={status !== "idle"}
        onDraft={(text) => chat.setState({ draft: text })}
        onSend={send}
        onStop={() => chat.getState().stop()}
        about={chosen.length > 0 ? listed(chosen) : undefined}
        onLeaveOut={() => {
          ui.setState({ aboutLeftOut: selection });
          field.current?.focus();
        }}
        aside={
          // Its words stand under the field's edge.
          status === "idle" && messages.length > 0 && !tooLong ? (
            <Button
              variant="ghost"
              size="sm"
              className={chosen.length > 0 ? "-ml-3 max-sm:ml-0 max-sm:px-1.5" : "-ml-3"}
              onClick={wantAnew}
            >
              New conversation
            </Button>
          ) : null
        }
      />
      <Announcer messages={messages} status={status} notDone={notDone} />
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        title="Start a new conversation?"
        description={`The open proposal goes with this one. ${
          proposal && isMade(graph, proposal.proposal)
            ? "The model already has all of it."
            : "Nothing of it has been added to the model."
        }`}
        // Once begun, whichever button asked has gone.
        finalFocus={() => askedFrom.current ?? (isCoarse() ? list.current : field.current)}
        footer={
          <>
            <DialogClose>Cancel</DialogClose>
            <Button variant="destructive" autoFocus onClick={startAnew}>
              Start anew
            </Button>
          </>
        }
      />
    </div>
  );
}
