import type { ChangeRequest, ChangeResponse } from "@strata/core";
import { ApiError } from "../api/client.ts";

export type SaveState = "saved" | "saving" | "offline";

/** What the saver asks of, and tells, whoever fills its queue. */
export interface Outbox<Batch> {
  /** Readies the batch at the head of the queue for being written, which may take a request of its own. */
  prepare(batch: Batch): Promise<void>;
  /** The request for the batch at the head, or null when there is nothing to send for it. */
  write(batch: Batch): ChangeRequest | null;
  /** The request for a batch that far behind the head, or null if it cannot be written ahead of its turn. */
  draft(batch: Batch, ahead: number): ChangeRequest | null;
  /** The batch is on its way and may reach the server, so what it says can no longer change. */
  sent(batch: Batch): void;
  send(request: ChangeRequest, options?: { keepalive: boolean }): Promise<ChangeResponse>;
  saved(batch: Batch, answer: ChangeResponse): void;
  /** The batch left the queue unsent, because write gave nothing. */
  skipped(batch: Batch): void;
  /** The model was not at the revision the batch expected. It will be written again. */
  outdated(batch: Batch): void;
  /** The server will not take the head of the queue, and the whole queue has been dropped. */
  refused(error: ApiError, lost: Batch[]): void;
  /** The state may no longer be what it was. */
  changed(): void;
}

export interface Saver<Batch> {
  readonly state: SaveState;
  /** What the server has not confirmed yet, in the order it is sent. */
  batches(): Batch[];
  add(batch: Batch): void;
  /** Empties the queue and says what was in it. */
  drop(): Batch[];
  /** Stops for good: no more timers, listeners or requests, whatever is still unsaved. */
  dispose(): void;
}

// In milliseconds; the last one repeats.
const RETRY_AFTER = [1000, 2000, 4000, 8000, 15_000];
// A browser refuses keepalive requests once those on their way hold more than this.
const KEEPALIVE_LIMIT = 64 * 1024;

/** Whether the same request may succeed later. */
function passing({ status, code }: ApiError): boolean {
  // An answer that is not the server's own comes from something in between, such as a proxy or a sign-in page.
  // What it says about the batch cannot be trusted, except that it is too large.
  if (code === "unexpected") return status !== 413;
  return status === 0 || status >= 500 || status === 408 || status === 429;
}

/** Sends batches one at a time, in order, until the server has each of them or refuses one. */
export function createSaver<Batch>(outbox: Outbox<Batch>): Saver<Batch> {
  // The request is kept from the first time it is sent, so that a retry repeats it exactly.
  let queue: { batch: Batch; request?: ChangeRequest }[] = [];
  let sending = false;
  let offline = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listening = false;
  let disposed = false;

  function stopWaiting(): void {
    clearTimeout(timer);
    timer = undefined;
  }

  /** Listens only while there is something unsaved. */
  function listen(): void {
    const needed = !disposed && queue.length > 0;
    if (needed === listening) return;
    listening = needed;
    for (const [type, listener] of [["online", retryNow], ["pagehide", flush], ["beforeunload", warn]] as [string, EventListener][]) {
      if (needed) window.addEventListener(type, listener);
      else window.removeEventListener(type, listener);
    }
  }

  function update(): void {
    if (queue.length === 0) {
      stopWaiting();
      offline = false;
      failures = 0;
    }
    listen();
    outbox.changed();
  }

  async function pump(): Promise<void> {
    if (sending || timer !== undefined || disposed) return;
    sending = true;
    // A batch dropped or a saver disposed while waiting is no longer this loop's to handle.
    const gone = (head: (typeof queue)[number]) => disposed || queue[0] !== head;
    while (!disposed && queue.length > 0) {
      const head = queue[0]!;
      try {
        if (!head.request) {
          await outbox.prepare(head.batch);
          if (gone(head)) continue;
          const request = head.request ?? outbox.write(head.batch);
          if (!request) {
            queue.shift();
            outbox.skipped(head.batch);
            update();
            continue;
          }
          head.request = request;
          outbox.sent(head.batch);
        }
        const answer = await outbox.send(head.request);
        if (gone(head)) continue;
        queue.shift();
        offline = false;
        failures = 0;
        outbox.saved(head.batch, answer);
        update();
      } catch (error) {
        if (gone(head)) continue;
        const reason = error instanceof ApiError ? error : new ApiError(0, "unknown", "Something went wrong.");
        if (reason.status === 409 && head.request?.expectedRevision !== undefined) {
          head.request = undefined;
          outbox.outdated(head.batch);
        } else if (passing(reason)) {
          offline = true;
          const wait = RETRY_AFTER[Math.min(failures, RETRY_AFTER.length - 1)]!;
          failures += 1;
          timer = setTimeout(() => {
            timer = undefined;
            void pump();
          }, wait);
          update();
          break;
        } else {
          const lost = queue.splice(0).map(({ batch }) => batch);
          outbox.refused(reason, lost);
          update();
        }
      }
    }
    sending = false;
  }

  function retryNow(): void {
    stopWaiting();
    offline = false;
    failures = 0;
    outbox.changed();
    void pump();
  }

  /** As the page is hidden, which may be its end: sends what fits, never a batch without those before it. */
  function flush(): void {
    let room = KEEPALIVE_LIMIT;
    for (const [ahead, entry] of queue.entries()) {
      const request = entry.request ?? outbox.draft(entry.batch, ahead);
      if (!request) break;
      room -= new TextEncoder().encode(JSON.stringify(request)).length;
      if (room < 0) break;
      entry.request = request;
      outbox.sent(entry.batch);
      // Whether it arrived is learnt by sending it again, should the page live on.
      outbox.send(request, { keepalive: true }).catch(() => {});
      // The server may refuse this one as stale, and then must not have what was queued behind it.
      if (request.expectedRevision !== undefined) break;
    }
  }

  function warn(event: BeforeUnloadEvent): void {
    event.preventDefault();
  }

  return {
    get state() {
      if (queue.length === 0) return "saved";
      return offline ? "offline" : "saving";
    },
    batches: () => queue.map(({ batch }) => batch),
    add(batch) {
      queue.push({ batch });
      listen();
      void pump();
    },
    drop() {
      const lost = queue.map(({ batch }) => batch);
      queue = [];
      update();
      return lost;
    },
    dispose() {
      disposed = true;
      stopWaiting();
      listen();
    },
  };
}
