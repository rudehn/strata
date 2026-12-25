// The open proposal, at the bottom of the chat until it is accepted or discarded: what it would do in each layer, and
// what stands in the way of that.
import { Badge, Button } from "@rudehn/ui";
import { isMade, standingOf } from "@strata/core";
import type { Graph, LayerId } from "@strata/core";
import { ChevronRight } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { ChatState } from "./chatStore.ts";
import type { OpenProposal } from "./conversations.ts";
import { changedOf, summaryOf } from "./proposalWords.ts";

// Beyond these many, the rest are asked for.
const AT_ONCE = 5;

export interface ProposalCardProps {
  open: OpenProposal;
  graph: Graph;
  status: ChatState["status"];
  /** The layer on screen, which "Show" stays in where the proposal touches it. */
  layer?: LayerId;
  /** With the model as it is shown here, where it is accepted although that has changed since. */
  onAccept: (anyway?: Graph) => void;
  onDiscard: () => void;
  onAskAgain: () => void;
  onOpenLayer: (layer: LayerId, ids: string[]) => void;
  onGo: (kind: "node" | "connection", id: string) => void;
  /** The card goes, and the keyboard was on it. */
  onGone: () => void;
}

/**
 * Keeps the keyboard from falling to the page, which the editor takes for the canvas: the card takes it when the
 * button that had it goes, and says so when the whole card does.
 */
function useKeptFocus(onGone: () => void) {
  const card = useRef<HTMLElement>(null);
  const last = useRef<Element>(null);
  const gone = useRef(onGone);
  useLayoutEffect(() => {
    gone.current = onGone;
    const had = last.current;
    if (had && !had.isConnected && document.activeElement === document.body) card.current?.focus({ preventScroll: true });
  });
  // Run while what it holds is still in the page.
  useLayoutEffect(() => {
    const element = card.current!;
    return () => {
      if (element.contains(document.activeElement)) gone.current();
    };
  }, []);
  return {
    card,
    onFocus: (event: { target: Element }) => (last.current = event.target),
  };
}

/** A row that leads somewhere. */
function Row({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <li>
      <Button
        variant="ghost"
        size="sm"
        className="-mx-2 h-auto min-h-(--control-height-compact) w-[calc(100%+1rem)] justify-between gap-2 px-2 py-1 text-left font-normal whitespace-normal"
        onClick={onClick}
      >
        <span className="min-w-0 wrap-anywhere">{children}</span>
        <ChevronRight aria-hidden="true" className="shrink-0 text-muted-foreground" />
      </Button>
    </li>
  );
}

/** A list of which the first few are shown until the rest are asked for. */
function Few<T>({ all, row, first = AT_ONCE }: { all: readonly T[]; row: (each: T) => ReactNode; first?: number }) {
  const [whole, setWhole] = useState(false);
  // One more would take the room of the button that asks for it.
  const short = !whole && all.length > first + 1;
  return (
    <div>
      <ul>{(short ? all.slice(0, first) : all).map(row)}</ul>
      {all.length > first + 1 && (
        <Button variant="ghost" size="sm" className="-mx-2 px-2 text-muted-foreground" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Show fewer" : `and ${all.length - first} more`}
        </Button>
      )}
    </div>
  );
}

/** Whether what is in the box is more than fits, so that the keyboard must be able to scroll it. */
function useOverflowing() {
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const element = box.current!;
    const look = () => setOver(element.scrollHeight > element.clientHeight + 1);
    look();
    const observer = new ResizeObserver(look);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  });
  return { box, over };
}

export function ProposalCard(props: ProposalCardProps) {
  const { open, graph, status, layer = null, onAccept, onDiscard, onAskAgain, onOpenLayer, onGo } = props;
  const { proposal, unfinished } = open;
  const title = useId();
  const { card, onFocus } = useKeptFocus(props.onGone);
  const { box, over } = useOverflowing();

  // Made already, it has nothing left to fit or not.
  const made = useMemo(() => isMade(graph, proposal), [graph, proposal]);
  const standing = useMemo(() => standingOf(graph, proposal), [graph, proposal]);
  const state = made ? "made" : standing.state;
  const summary = useMemo(
    // Whoever accepts over a change is told all that would go, however few lines there are.
    () => (made || standing.state === "broken" ? undefined : summaryOf(graph, standing.graph, standing.state === "changed")),
    [graph, made, standing],
  );
  const changes = !made && standing.state === "changed" ? changedOf(graph, standing.changes) : [];

  const waits = status !== "idle";
  /** The second click of a double click lands on what has taken the first one's place, and means nothing. */
  const pressed = (act: () => void) => (event: MouseEvent) => {
    if (!waits && event.detail < 2) act();
  };
  const shown = summary?.layers.find((each) => each.layer === layer) ?? summary?.layers[0];

  return (
    <section
      ref={card}
      tabIndex={-1}
      onFocus={onFocus}
      aria-labelledby={title}
      data-proposal={state}
      className="my-2 flex min-h-0 flex-col gap-2 *:shrink-0 rounded-lg border border-border bg-card p-3 text-card-foreground max-sm:my-1 max-sm:gap-1.5 max-sm:p-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <div className="flex min-h-(--control-height-compact) items-center gap-2">
        <h3 id={title} className="font-medium">
          Proposal
        </h3>
        {unfinished && <Badge variant="warning">Unfinished</Badge>}
        {shown && (
          <Button variant="outline" size="sm" className="ml-auto" onClick={() => onOpenLayer(shown.layer, shown.ids)}>
            Show
          </Button>
        )}
      </div>
      <div
        ref={box}
        tabIndex={over ? 0 : undefined}
        role={over ? "group" : undefined}
        aria-label={over ? "What is proposed" : undefined}
        // Its edges are drawn when there is more than shows. As wide as the rows, which else lose their sides.
        className={`-mx-2 px-2 flex max-h-[40dvh] min-h-12 shrink! flex-col gap-2 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
          over ? "border-y border-border" : ""
        }`}
      >
        {unfinished && (
          <p className="text-muted-foreground">The answer broke off before the proposal was finished.</p>
        )}
        {state === "made" && <p>The model already has all of this, so there is nothing left to do.</p>}
        {standing.state === "broken" && state !== "made" && (
          <p role="status" className="text-warning-text">
            It no longer fits the model, so it is not drawn. {standing.reason}
          </p>
        )}
        {changes.length > 0 && (
          <div role="status">
            <p className="text-warning-text">Changed in the model since this was proposed:</p>
            <Few
              all={changes}
              // Few, so that what accepting would do starts in sight under them.
              first={2}
              row={({ kind, id, text }) =>
                kind === "model" ? (
                  <li key="model" className="py-1 wrap-anywhere">
                    {text}
                  </li>
                ) : (
                  <Row key={id} onClick={() => onGo(kind === "node" ? "node" : "connection", id)}>
                    {text}
                  </Row>
                )
              }
            />
          </div>
        )}
        {summary && (
          <div>
            {changes.length > 0 && <p className="text-muted-foreground">Accepting it anyway would do this:</p>}
            {summary.layers.length > 0 && (
              <Few
                all={summary.layers}
                row={(each) => (
                  <Row key={each.layer ?? "top"} onClick={() => onOpenLayer(each.layer, each.ids)}>
                    {each.text}
                  </Row>
                )}
              />
            )}
            {summary.model && <p className="py-1 wrap-anywhere">{summary.model}</p>}
          </div>
        )}
      </div>
      {/* Outside what scrolls, so that it is seen whatever else is. */}
      {summary?.goes && <p className="text-muted-foreground">{summary.goes}</p>}
      {waits && status !== "elsewhere" && status !== "accepting" && (
        <p className="text-muted-foreground">You can accept or discard once the answer has finished.</p>
      )}
      {/*
        Three do not fit beside each other in the side panel: the one to press first then has a row of its own. A
        phone's sheet is wider, and has no height to spare.
      */}
      <div
        className={`flex flex-wrap gap-2 ${
          state === "changed" ? "sm:grid sm:grid-cols-2 sm:[&>:first-child]:col-span-2" : ""
        }`}
      >
        {state === "fits" && (
          <Button key="accept" variant="primary" size="sm" aria-disabled={waits} onClick={pressed(() => onAccept())}>
            Accept
          </Button>
        )}
        {state === "changed" && (
          <Button key="anyway" variant="primary" size="sm" aria-disabled={waits} onClick={pressed(() => onAccept(graph))}>
            Accept anyway
          </Button>
        )}
        {state === "made" && (
          <Button key="made" variant="primary" size="sm" aria-disabled={waits} onClick={pressed(() => onAccept())}>
            Mark as accepted
          </Button>
        )}
        {(state === "changed" || state === "broken") && (
          <Button
            key="again"
            variant={state === "broken" ? "primary" : "outline"}
            size="sm"
            aria-disabled={waits}
            onClick={pressed(onAskAgain)}
          >
            Ask again
          </Button>
        )}
        {state !== "made" && (
          <Button key="discard" variant="outline" size="sm" aria-disabled={waits} onClick={pressed(onDiscard)}>
            Discard
          </Button>
        )}
      </div>
    </section>
  );
}
