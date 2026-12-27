// The bar at the bottom of the canvas while an arrangement is previewed: the layouts to try, then Cancel and Keep. It also
// has the layout that is chosen worked out, of the layer as it is.
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Button } from "@rudehn/ui";
import { unavailable } from "@strata/layout";
import { useReactFlow } from "@xyflow/react";
import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useStore } from "zustand";
import { useCommands } from "../canvas/commands.ts";
import { useEditor } from "../canvas/ui.ts";
import { viewOf } from "../layer.ts";
import { fitAll } from "../panel/usePanelPlacement.ts";
import { createLayoutClient } from "./layoutClient.ts";
import { LAYOUTS } from "./layouts.ts";
import { canKeep, inputOf, sameInput } from "./preview.ts";
import type { Arranging } from "./preview.ts";

// How long a layout may take before the bar says that it is working.
const PATIENCE = 200;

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

/** Says on the page how far up the bar reaches, for messages to stand over it and not on it: see arrange.css. */
function useRoomForMessages(bar: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = bar.current!;
    const root = document.documentElement;
    const say = () => root.style.setProperty("--arrange-bar", `${window.innerHeight - element.getBoundingClientRect().top}px`);
    say();
    // It wraps onto more rows in a narrow window.
    const sizes = new ResizeObserver(say);
    sizes.observe(element);
    window.addEventListener("resize", say);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", say);
      root.style.removeProperty("--arrange-bar");
    };
  }, [bar]);
}

function Bar({ arranging }: { arranging: Arranging }) {
  const { kind, shown, failed } = arranging;
  const { store, ui, layer, memory, hidden } = useEditor();
  const commands = useCommands();
  const flow = useReactFlow();
  const graph = useStore(store, (state) => state.graph);
  const unseen = useStore(hidden, (state) => state.types);
  const now = useMemo(() => inputOf(viewOf(graph, layer, unseen), memory.places), [graph, layer, unseen, memory]);
  // The same object for as long as it says the same, so that only a change that matters to a layout has it run again.
  const [input, setInput] = useState(now);
  if (input !== now && !sameInput(input, now)) setInput(now);
  const ready = canKeep(arranging, input);
  const slow = useSlow(!ready && !failed, kind);
  const offered = LAYOUTS.map((layout) => ({ ...layout, reason: unavailable(input, layout.kind) }));
  const layouts = useRef<HTMLDivElement>(null);
  const why = useId();
  const bar = useRef<HTMLDivElement>(null);
  useRoomForMessages(bar);

  useEffect(() => {
    function settle(part: Partial<Arranging>): void {
      const { arranging } = ui.getState();
      if (arranging?.kind === kind) ui.setState({ arranging: { ...arranging, ...part } });
    }
    client.run(input, kind).then(
      (places) => places && settle({ shown: { kind, places, input }, failed: false }),
      // The cards stay where they are, and the preview open.
      () => settle({ failed: true }),
    );
  }, [ui, input, kind]);
  useEffect(() => () => client.stop(), []);

  // Zooms to fit as a layout is first shown, not as it is worked out again.
  const shownKind = shown?.kind;
  useEffect(() => {
    if (!shownKind) return;
    // Once the canvas has the cards in their new places.
    const frame = requestAnimationFrame(() => fitAll(flow));
    return () => cancelAnimationFrame(frame);
  }, [shownKind, flow]);

  useEffect(() => {
    // A frame on, by when the group knows its radios: one focused before that is not the one the arrows start from.
    const frame = requestAnimationFrame(() =>
      layouts.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-2">
      <div
        ref={bar}
        data-arrange-bar
        role="group"
        aria-label="Arrange"
        className="pointer-events-auto relative flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card p-1.5 shadow-md"
      >
        <p role="status" className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap">
          {slow && (
            <span className="flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground shadow-md">
              <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
              Working
            </span>
          )}
        </p>
        <RadioGroup
          ref={layouts}
          data-arrange-layouts
          aria-label="Layout"
          value={kind}
          onValueChange={commands.pickLayout}
          className="flex flex-wrap justify-center gap-0.5"
        >
          {offered.map(({ kind, name, reason }) => (
            <Radio.Root
              key={kind}
              value={kind}
              disabled={reason !== null}
              title={reason ?? undefined}
              aria-describedby={reason ? `${why}${kind}` : undefined}
              className="inline-flex h-(--control-height-compact) cursor-pointer items-center rounded-md border border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring not-data-checked:not-data-disabled:hover:bg-secondary-hover not-data-checked:not-data-disabled:hover:text-foreground data-checked:border-input data-checked:bg-secondary-hover data-checked:text-foreground data-disabled:cursor-default data-disabled:text-[color:color-mix(in_srgb,var(--foreground)_50%,var(--background))]"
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
        <div className="flex gap-1 border-border pl-3 sm:border-l max-sm:pl-0">
          <Button variant="ghost" size="sm" onClick={commands.cancelArranging}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" aria-disabled={!ready} onClick={commands.keepArrangement}>
            Keep
          </Button>
        </div>
      </div>
    </div>
  );
}
