// The open proposal, at the bottom of the chat until it is accepted or discarded: what it would do in each layer, and
// what stands in the way of that.
import { Badge, Button, TextLink } from "@rudehn/ui";
import { isMade, standingOf } from "@strata/core";
import type { Graph, LayerId } from "@strata/core";
import { ChevronRight } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { ChatState } from "./chatStore.ts";
import type { OpenProposal } from "./conversations.ts";
import { changedOf, summaryOf } from "./proposalWords.ts";
import type { ValueLine } from "./proposalWords.ts";

// Beyond these many, the rest are asked for.
const AT_ONCE = 5;
const VALUES_AT_ONCE = 3;
// A text longer than this, or with more than one line, is cut short until the whole is asked for.
const CLIP = 60;

export interface ProposalCardProps {
  open: OpenProposal;
  graph: Graph;
  status: ChatState["status"];
  /** Accepting anyway was just refused, the model having changed once more. */
  again?: boolean;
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
function Row(props: { children: ReactNode; under?: ReactNode; layer?: boolean; onClick: () => void }) {
  const { children, under, layer, onClick } = props;
  return (
    <li data-layer={layer ? "" : undefined}>
      <Button
        variant="ghost"
        size="sm"
        className="-mx-2 h-auto min-h-(--control-height-compact) w-[calc(100%+1rem)] justify-between gap-2 px-2 py-1 text-left font-normal whitespace-normal"
        onClick={onClick}
      >
        <span className="min-w-0 wrap-anywhere">{children}</span>
        <ChevronRight aria-hidden="true" className="shrink-0 text-muted-foreground" />
      </Button>
      {under}
    </li>
  );
}

const isLong = (text: string) => text.length > CLIP || text.includes("\n");

/** The start of a text, by whole characters, and on one line. */
function clipped(text: string): string {
  if (!isLong(text)) return text;
  return `${[...text.replace(/\s+/g, " ")].slice(0, CLIP).join("").trimEnd()}…`;
}

/** What one value of one thing would become. Its texts are from outside, and each is kept to itself. */
function Value({ name, property, lead, value }: Omit<ValueLine, "key">) {
  const [whole, setWhole] = useState(false);
  const long = [name, property, value].some((text) => text !== undefined && isLong(text));
  const shown = (text: string) => <bdi>{whole ? text : clipped(text)}</bdi>;
  return (
    <li className="py-0.5 text-muted-foreground wrap-anywhere whitespace-pre-wrap">
      {shown(name)}: {property !== undefined && <>{shown(property)} </>}
      {lead}
      {value !== undefined && <> “{shown(value)}”</>}
      {long && (
        <>
          {" "}
          <TextLink render={<button type="button" />} className="cursor-pointer" aria-expanded={whole} onClick={() => setWhole(!whole)}>
            {whole ? "Read less" : "Read all"}
          </TextLink>
        </>
      )}
    </li>
  );
}

const values = (all: readonly ValueLine[]) => (
  <Few all={all} first={VALUES_AT_ONCE} row={({ key, ...line }) => <Value key={key} {...line} />} />
);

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

/**
 * Whether what is in the box is more than fits, so that the keyboard must be able to scroll it, and whether a layer's
 * line is among what does not show.
 * @param layers How many there are, of which some may be waiting to be asked for.
 */
function useOverflowing(layers: number) {
  const box = useRef<HTMLDivElement>(null);
  const [{ over, unseen }, setSeen] = useState({ over: false, unseen: false });
  useLayoutEffect(() => {
    const element = box.current!;
    const look = () => {
      const lines = element.querySelectorAll("[data-layer] > button > span");
      // By its words, not the room round them. Where they stand in all that the box holds, however far it is scrolled.
      const bottom = lines.length
        ? lines[lines.length - 1]!.getBoundingClientRect().bottom - element.getBoundingClientRect().top + element.scrollTop
        : 0;
      const now = {
        over: element.scrollHeight > element.clientHeight + 1,
        unseen: layers > 1 && (lines.length < layers || bottom > element.clientHeight + 1),
      };
      setSeen((last) => (last.over === now.over && last.unseen === now.unseen ? last : now));
    };
    look();
    const observer = new ResizeObserver(look);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  });
  return { box, over, unseen };
}

export function ProposalCard(props: ProposalCardProps) {
  const { open, graph, status, again = false, layer = null, onAccept, onDiscard, onAskAgain, onOpenLayer, onGo } = props;
  const { proposal, unfinished } = open;
  const title = useId();
  const { card, onFocus } = useKeptFocus(props.onGone);

  // Made already, it has nothing left to fit or not.
  const made = useMemo(() => isMade(graph, proposal), [graph, proposal]);
  const standing = useMemo(() => standingOf(graph, proposal), [graph, proposal]);
  const state = made ? "made" : standing.state;
  const counted = useMemo(
    () => (made || standing.state === "broken" ? undefined : summaryOf(graph, standing.graph)),
    [graph, made, standing],
  );
  const { box, over, unseen } = useOverflowing(counted?.layers.length ?? 0);
  // Whoever accepts over a change, or without all the lines in view, is told all that would go, however few there are.
  const all = standing.state === "changed" || over;
  const summary = useMemo(
    () => (counted && standing.state !== "broken" && all ? summaryOf(graph, standing.graph, true) : counted),
    [counted, graph, standing, all],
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
      className="my-2 flex min-h-0 [@media(max-height:32rem)]:shrink-0 flex-col gap-2 *:shrink-0 rounded-lg border border-border bg-card p-3 text-card-foreground max-sm:my-1 max-sm:gap-1 max-sm:p-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <div className="flex min-h-(--control-height-compact) items-center gap-2">
        <h3 id={title} className="font-medium">
          Proposal
        </h3>
        {unfinished && <Badge variant="warning">Unfinished</Badge>}
        {shown && (
          <Button variant="outline" size="sm" className="ml-auto max-sm:-my-1" onClick={() => onOpenLayer(shown.layer, shown.ids)}>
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
        className={`-mx-2 px-2 flex max-h-[40dvh] min-h-12 shrink! flex-col gap-2 overflow-y-auto max-sm:min-h-8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
          over ? "border-y border-border" : ""
        }`}
      >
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
                  <Row
                    key={each.layer ?? "top"}
                    layer
                    under={each.values.length > 0 && <div className="pl-2">{values(each.values)}</div>}
                    onClick={() => onOpenLayer(each.layer, each.ids)}
                  >
                    {each.text}
                  </Row>
                )}
              />
            )}
            {summary.model.length > 0 && values(summary.model)}
          </div>
        )}
        {/* Last, so that what is proposed is what shows where there is room for little. The badge above says it too. */}
        {unfinished && (
          <p className="text-muted-foreground">The answer broke off before the proposal was finished.</p>
        )}
      </div>
      {/* Outside what scrolls, so that it is seen whatever else is. */}
      {summary && (unseen || summary.goes) && (
        <p className="text-muted-foreground">
          {unseen && <span>It touches {summary.layers.length} layers. </span>}
          {summary.goes}
        </p>
      )}
      {again && state === "changed" && (
        <p role="status" className="text-warning-text">
          It has changed again since.
        </p>
      )}
      {waits && status !== "elsewhere" && status !== "accepting" && (
        <p className="text-muted-foreground">You can accept or discard once the answer has finished.</p>
      )}
      {/*
        Three do not fit beside each other in the side panel: the one to press first then has a row of its own. A
        phone's sheet is wider, and has no height to spare.
      */}
      <div
        // Three stand in one row on a phone. On a screen too short for the whole card they stay at the bottom of what
        // there is of it, while the rest scrolls.
        className={`flex flex-wrap gap-2 max-sm:gap-1.5 max-sm:*:px-2.5 [@media(max-height:32rem)]:sticky [@media(max-height:32rem)]:bottom-0 [@media(max-height:32rem)]:bg-card [@media(max-height:32rem)]:py-1 ${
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
