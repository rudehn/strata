// The worker that layouts are worked out in: ELK is large, and one call of it can take seconds.
// First, before anything makes a schema.
import "../../lib/noEval.ts";
import { arrange } from "@strata/layout";
import type { LayoutInput, LayoutKind, Places } from "@strata/layout";
import { createEngine } from "@strata/layout/engine";

/** What the worker is told: a run, which makes the one before it stale, or that no run is wanted. */
export type Message = { id: number; input: LayoutInput; kind: LayoutKind } | { stop: true };
/**
 * What it says once it has loaded and hears what it is told, and what it answers each run with. The places are null for
 * a stale one, which says that the worker is free of it.
 */
export type Answer = { ready: true } | { id: number; places: Places | null } | { id: number; error: string };

const engine = createEngine();
let wanted: number | undefined;

const answer = (message: Answer) => self.postMessage(message);

// ELK, on being brought in, listens for messages of its own. This takes its place, which adding a listener would not.
self.onmessage = ({ data }: MessageEvent<Message>) => {
  if ("stop" in data) {
    wanted = undefined;
    return;
  }
  const { id, input, kind } = data;
  wanted = id;
  arrange(input, kind, engine, () => wanted !== id).then(
    (places) => answer({ id, places }),
    (error: unknown) => answer({ id, error: error instanceof Error ? error.message : String(error) }),
  );
};

answer({ ready: true });
