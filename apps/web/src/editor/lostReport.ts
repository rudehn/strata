// Holds back what is to be said about lost changes until it can be said in one message.
import type { ApiError } from "../api/client.ts";
import { lostMessage } from "./lostMessage.ts";
import type { Refused } from "./lostMessage.ts";
import type { SaveState } from "./saver.ts";

type Lost = Refused["batches"][number];

export interface LostReport {
  /** Notes what the server has refused. */
  add(error: ApiError, lost: Lost[]): void;
  /** Says what was lost, once no more can follow it or the rest has to wait. */
  tell(): void;
}

export function createLostReport(
  queue: { readonly state: SaveState; batches(): Lost[] },
  notify: (message: string) => void,
): LostReport {
  // Refusals not yet told of, and the batches that were queued at the first of them, which may follow it for the same
  // cause. Whatever is made later cannot.
  let untold: Refused[] = [];
  let awaited = new Set<Lost>();
  // What the lost changes were to add.
  const never = new Set<string>();
  return {
    add(error, lost) {
      // With nothing lost there is nothing to keep a record of: that the model has gone shows by itself.
      if (lost.length === 0) return;
      if (untold.length === 0) awaited = new Set(queue.batches());
      untold.push({ error, batches: lost });
    },
    tell() {
      if (untold.length === 0) return;
      if (queue.state === "saving" && queue.batches().some((batch) => awaited.has(batch))) return;
      const message = lostMessage(untold, never);
      untold = [];
      notify(message);
    },
  };
}
