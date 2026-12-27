// The bar at the bottom of the canvas while an arrangement is previewed: the layouts to try, then Cancel and Keep. It also
// has the layout that is chosen worked out, of the layer as it is, and ends the preview where that cannot go on.
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Button, cn } from "@rudehn/ui";
import { unavailable } from "@strata/layout";
import { useReactFlow } from "@xyflow/react";
import { CircleAlert, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useStore } from "zustand";
import { useCommands } from "../canvas/commands.ts";
import { chosenLayout } from "../canvas/focus.ts";
import { useEditor } from "../canvas/ui.ts";
import { usePhone } from "../../lib/phone.ts";
import { viewOf } from "../layer.ts";
import { fitAll } from "../panel/usePanelPlacement.ts";
import { useProposal } from "../proposals.ts";
import { createLayoutClient } from "./layoutClient.ts";
import { LAYOUTS } from "./layouts.ts";
import { canKeep, inputOf, sameInput } from "./preview.ts";
import type { Arranging } from "./preview.ts";

// How long a layout may take before the bar says that it is working.
const PATIENCE = 200;

const PROPOSED = "The chat made a proposal, so the preview was closed.";
const TOO_FEW = "This layer has fewer than two cards now, so the preview was closed.";
const FAILED = "The layout could not be worked out.";
// A tab left open over a deploy asks for a layout engine that is gone, however often it is tried.
const AGAIN = `${FAILED} Reload the page if this keeps happening.`;

// One for the page, as its worker, with the engine in it, is kept from one preview to the next.
const client = createLayoutClient();

export function ArrangeBar() {
  const { ui } = useEditor();
  const arranging = useStore(ui, (state) => state.arranging);
  return arranging && <Bar arranging={arranging} />;
}

/** Whether something has been going on for longer than the patience there is with it, counted anew for each `of`. */
function useSlow(going: boolean, of: unknown): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!going) return;
    const timer = setTimeout(() => setSlow(true), PATIENCE);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [going, of]);
  return slow;
}

/**
 * The way to try a failed layout again. It goes as a new try starts, however that came about. What the keyboard does
 * then, when the button is pressed, is up to who is told of it: not every browser puts the keyboard on a pressed button.
 */
function TryAgain({ onClick, onGone }: { onClick: () => void; onGone: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // Before the button leaves the page, while the keyboard may still be on it, which it is not to be left on nothing by.
  useLayoutEffect(() => {
    const element = button.current;
    return () => {
      if (document.activeElement === element) onGone();
    };
  }, [onGone]);
  return (
    <Button ref={button} variant="outline" size="sm" className="h-6 min-h-0 shrink-0 px-2 text-xs max-sm:h-11 max-sm:px-3 max-sm:text-sm" onClick={onClick}>
      Try again
    </Button>
  );
}

/** Says on the page how far up the bar reaches, for messages to stand over it and not on it: see arrange.css. */
function useRoomForMessages(bar: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = bar.current!;
    const root = document.documentElement;
    // What is said above the bar is part of what messages stand clear of.
    const status = element.querySelector("[data-arrange-status]")!;
    const say = () => {
      const above = status.getBoundingClientRect();
      const top = Math.min(element.getBoundingClientRect().top, above.height > 0 ? above.top : Infinity);
      root.style.setProperty("--arrange-bar", `${window.innerHeight - top}px`);
    };
    say();
    // It wraps onto more rows in a narrow window.
    const sizes = new ResizeObserver(say);
    sizes.observe(element);
    sizes.observe(status);
    window.addEventListener("resize", say);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", say);
      root.style.removeProperty("--arrange-bar");
    };
  }, [bar]);
}

/**
 * Marks the end of the bar, Cancel and Keep, while it has wrapped onto a row of its own, where the line at its side
 * would stand beside nothing. The mark changes no width, so that it cannot change what wraps.
 */
function useLineBesideOnly(bar: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = bar.current!;
    const ends = element.querySelector<HTMLElement>("[data-arrange-ends]")!;
    const say = () => {
      const layouts = element.querySelector<HTMLElement>("[data-arrange-layouts]")!;
      ends.toggleAttribute("data-wrapped", ends.offsetTop >= layouts.offsetTop + layouts.offsetHeight);
    };
    say();
    const sizes = new ResizeObserver(say);
    sizes.observe(element);
    return () => sizes.disconnect();
  }, [bar]);
}

/** Ends the preview, with the reason said, once there is one to give. */
function useClosed(why: string | null): void {
  const { closeArranging } = useCommands();
  useEffect(() => {
    if (!why) return;
    // Not from within React's own work, as ending draws at once. By then another layer may have ended it.
    const timer = setTimeout(() => closeArranging(why));
    return () => clearTimeout(timer);
  }, [why, closeArranging]);
}

function Bar({ arranging }: { arranging: Arranging }) {
  const { kind, asked, replaced, shown, failed } = arranging;
  const { store, ui, modelId, layer, memory, hidden } = useEditor();
  const commands = useCommands();
  const flow = useReactFlow();
  const graph = useStore(store, (state) => state.graph);
  const unseen = useStore(hidden, (state) => state.types);
  const now = useMemo(() => inputOf(graph, viewOf(graph, layer, unseen), memory.places), [graph, layer, unseen, memory]);
  // The same object for as long as it says the same, so that only a change that matters to a layout has it run again.
  const [input, setInput] = useState(now);
  if (input !== now && !sameInput(input, now)) setInput(now);
  const ready = canKeep(arranging, input);
  const slow = useSlow(!ready && !failed, kind);
  const offered = LAYOUTS.map((layout) => ({ ...layout, reason: unavailable(input, layout.kind) }));
  const layouts = useRef<HTMLDivElement>(null);
  // A frame on, by when the group knows its radios: one focused before that is not the one the arrows start from.
  const focusChosen = useCallback(() => requestAnimationFrame(() => chosenLayout()?.focus({ preventScroll: true })), []);
  const why = useId();
  const bar = useRef<HTMLDivElement>(null);
  useRoomForMessages(bar);
  useLineBesideOnly(bar);

  const proposal = useProposal(modelId);
  useClosed(proposal ? PROPOSED : input.cards.length < 2 ? TOO_FEW : null);

  // The layer may change so that the chosen layout is no longer to be had. Suggested always is.
  const unoffered = unavailable(input, kind) !== null;
  useEffect(() => {
    const { arranging } = ui.getState();
    if (!unoffered || !arranging) return;
    // Its radio is off now, and the keyboard goes on to the one that is chosen in its place.
    const within = layouts.current?.contains(document.activeElement);
    // Everything moves, so it counts as a choice, after which the view is fitted.
    const { asked, replaced } = arranging;
    ui.setState({ arranging: { ...arranging, kind: "suggested", asked: asked + 1, replaced: replaced + 1, failed: false } });
    if (within) focusChosen();
  }, [ui, unoffered, focusChosen]);

  useEffect(() => {
    if (unoffered) return;
    function settle(part: Partial<Arranging>): void {
      const { arranging } = ui.getState();
      if (arranging?.kind === kind) ui.setState({ arranging: { ...arranging, ...part } });
    }
    // What was said of an earlier try is not said of this one.
    settle({ failed: false });
    client.run(input, kind).then(
      (places) => places && settle({ shown: { kind, places, input, asked }, failed: false }),
      // The cards stay where they are, and the preview open.
      () => settle({ failed: client.failures > 1 ? "again" : "once" }),
    );
  }, [ui, input, kind, asked, unoffered]);
  useEffect(() => () => client.stop(), []);

  // On a phone the panel is put away, and what had the keyboard in it, such as the chat's field, loses it.
  const phone = usePhone();
  useLayoutEffect(() => {
    if (phone && document.activeElement?.closest('[data-slot="side-panel"]')) focusChosen();
  }, [phone, focusChosen]);

  // Zooms to fit as a layout that was chosen is first shown, not as it is worked out again. Also as the bar turns from
  // a sheet into a bar or back, as when a phone is turned, which leaves another room for the cards.
  const answered = shown?.asked;
  useEffect(() => {
    if (answered === undefined) return;
    // Once the canvas has the cards in their new places.
    const frame = requestAnimationFrame(() => fitAll(flow));
    return () => cancelAnimationFrame(frame);
  }, [answered, phone, flow]);

  useEffect(() => {
    const frame = focusChosen();
    return () => cancelAnimationFrame(frame);
  }, [focusChosen]);

  return (
    // On a phone it is a sheet as wide as the screen, as the panel it stands in for is.
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-2 max-sm:bottom-0 max-sm:px-0">
      <div
        ref={bar}
        data-arrange-bar
        role="group"
        aria-label="Arrange"
        className="pointer-events-auto relative flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card p-1.5 shadow-md max-sm:w-full max-sm:flex-col max-sm:items-stretch max-sm:gap-2 max-sm:rounded-t-xl max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:p-3 max-sm:pb-[calc(var(--space-3)+env(safe-area-inset-bottom))] max-sm:shadow-lg"
      >
        <div
          data-arrange-status
          // A failure on a phone is as wide as the buttons of the sheet, which its own button then lines up with.
          className={cn("absolute bottom-full left-1/2 mb-2 w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 text-balance", failed && "max-sm:w-[calc(100vw-1.5rem)]")}
        >
          <div
            className={cn(
              (slow || failed) && "flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground shadow-md",
              failed && "py-0.5 pr-0.5 text-foreground max-sm:justify-between max-sm:text-sm",
            )}
          >
            {/* There before there is anything to say, or it would not be announced. */}
            <p role="status">
              {slow && (
                <span className="flex items-center gap-1.5">
                  <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
                  Working
                </span>
              )}
              {failed && (
                <span className="flex items-center gap-1.5">
                  <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-destructive-text" />
                  {failed === "again" ? AGAIN : FAILED}
                </span>
              )}
            </p>
            {failed && (
              <TryAgain
                onClick={() => {
                  commands.pickLayout(kind);
                  focusChosen();
                }}
                onGone={focusChosen}
              />
            )}
          </div>
        </div>
        {/* Made anew when the chosen one is replaced, or Base UI would leave the Tab key's stop on the one that is off. */}
        <RadioGroup
          key={replaced}
          ref={layouts}
          data-arrange-layouts
          aria-label="Layout"
          value={kind}
          onValueChange={commands.pickLayout}
          // Two rows in the sheet: the two of columns, then the others.
          className="flex flex-wrap justify-center gap-0.5 max-sm:grid max-sm:grid-cols-6 max-sm:gap-2"
        >
          {offered.map(({ kind, name, reason }) => (
            <Radio.Root
              key={kind}
              value={kind}
              disabled={reason !== null}
              // Also by a click on the chosen one, which changes no value, to try it again after it failed.
              onClick={() => commands.pickLayout(kind)}
              title={reason ?? undefined}
              aria-describedby={reason ? `${why}${kind}` : undefined}
              className="inline-flex h-(--control-height-compact) cursor-pointer items-center justify-center rounded-md border border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground max-sm:col-span-2 max-sm:h-11 max-sm:border-border max-sm:data-disabled:border-[color:color-mix(in_srgb,var(--border)_50%,transparent)] max-sm:text-control max-sm:[&:nth-of-type(-n+2)]:col-span-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring not-data-checked:not-data-disabled:hover:bg-secondary-hover not-data-checked:not-data-disabled:hover:text-foreground data-checked:border-input data-checked:bg-secondary-hover data-checked:text-foreground data-disabled:cursor-default data-disabled:text-[color:color-mix(in_srgb,var(--foreground)_50%,var(--background))]"
            >
              {name}
            </Radio.Root>
          ))}
        </RadioGroup>
        {offered.map(
          ({ kind, reason }) =>
            reason && (
              <span key={kind} id={`${why}${kind}`} hidden>
                {reason}
              </span>
            ),
        )}
        <div data-arrange-ends className="flex gap-1 border-border sm:border-l sm:pl-3 sm:data-wrapped:border-transparent sm:data-wrapped:px-1.5 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2 max-sm:border-t max-sm:pt-2">
          <Button variant="ghost" size="sm" className="max-sm:h-11 max-sm:[--button-edge:var(--input)]" onClick={commands.cancelArranging}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" className="max-sm:h-11" aria-disabled={!ready} onClick={commands.keepArrangement}>
            Keep
          </Button>
        </div>
      </div>
    </div>
  );
}
