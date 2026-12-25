import type { ChangeRequest, ChangeResponse } from "@strata/core";
import { ApiError } from "../api/client.ts";

/** Why the queue is waiting: the server cannot be reached, or it refuses whatever this tab sends for now. */
type Held = "offline" | "blocked";

export type SaveState = "saved" | "saving" | Held;
/** How the wait for the queue ended. */
export type Settled = "saved" | "held" | "lost";

/** What the saver asks of, and tells, whoever fills its queue. */
export interface Outbox<Batch> {
  /** Readies the batch at the head of the queue for being written, which may take a request of its own. */
  prepare(batch: Batch): Promise<void>;
  /**
   * The request for a batch that far behind the head. Null at the head means that there is nothing to send for it;
   * further back, that it cannot be written ahead of its turn.
   */
  write(batch: Batch, ahead: number): ChangeRequest | null;
  /** The batch is on its way and may reach the server, so what it says can no longer change. */
  sent(batch: Batch): void;
  send(request: ChangeRequest, options?: { keepalive: boolean }): Promise<ChangeResponse>;
  saved(batch: Batch, answer: ChangeResponse): void;
  /** The batch left the queue unsent, because write gave nothing. */
  skipped(batch: Batch): void;
  /** The model was not at the revision the batch expected. It will be written again. */
  outdated(batch: Batch): void;
  /** The server will not take the head of the queue. Lost are that batch, or with it the whole queue. */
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
  /**
   * Resolves once nothing is waiting, "saved"; or once it cannot be saved for now, "held"; or once something that was
   * waiting is never going to be, "lost".
   */
  settled(): Promise<Settled>;
}

// In milliseconds; the last one repeats.
const RETRY_AFTER = [1000, 2000, 4000, 8000, 15_000];
/** How long to wait before trying again what has failed this many times before. */
export const retryDelay = (failures: number) => RETRY_AFTER[Math.min(failures, RETRY_AFTER.length - 1)]!;
// A browser refuses keepalive requests once those on their way hold more than this.
const KEEPALIVE_LIMIT = 64 * 1024;

/** Whether the same request may succeed later. */
function passing({ status, code }: ApiError): boolean {
  // The server refuses the host or the website, not the change: a setting that can be put right.
  if (status === 403) return true;
  // An answer that is not the server's own comes from something in between, such as a proxy or a sign-in page.
  // What it says about the batch cannot be trusted, except that it is too large.
  if (code === "unexpected") return status !== 413;
  return status === 0 || status >= 500 || status === 408 || status === 429;
}

/**
 * Whether a refusal is for what the batch holds: it does not fit the model, is not valid or is too large. What is queued
 * behind it may well be taken. Any other refusal is about the model or the caller, and would meet each batch in turn.
 */
const ofTheBatch = ({ status }: ApiError) => status === 400 || status === 413 || status === 422;

/** The answer, if it is one. Anything else leaves open whether the server has the batch. */
function checked(answer: ChangeResponse): ChangeResponse {
  const { revision, effects } = (answer ?? {}) as Partial<ChangeResponse>;
  if (Number.isInteger(revision) && Array.isArray(effects)) return answer;
  throw new ApiError(200, "unexpected", "The server gave an unexpected answer.");
}

/** Sends batches one at a time, in order, until the server has each of them or has refused it. */
export function createSaver<Batch>(outbox: Outbox<Batch>): Saver<Batch> {
  // The request is kept from the first time it is sent, so that a retry repeats it exactly.
  let queue: { batch: Batch; request?: ChangeRequest }[] = [];
  let sending = false;
  let held: Held | undefined;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listening = false;
  let disposed = false;
  const awaiting: ((outcome: Settled) => void)[] = [];

  function answerAwaiting(outcome: Settled): void {
    for (const answer of awaiting.splice(0)) answer(outcome);
  }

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
      held = undefined;
      failures = 0;
    }
    listen();
    outbox.changed();
    if (queue.length === 0) answerAwaiting("saved");
    else if (held) answerAwaiting("held");
  }

  function waitAndSend(): void {
    const wait = retryDelay(failures);
    failures += 1;
    timer = setTimeout(() => {
      timer = undefined;
      send();
    }, wait);
  }

  function send(): void {
    // A failure here is a fault in the app, not in the connection. It is reported, and the queue tries again later.
    pump().catch((error: unknown) => {
      reportError(error);
      listen();
      if (!disposed && timer === undefined && queue.length > 0) waitAndSend();
    });
  }

  async function pump(): Promise<void> {
    if (sending || timer !== undefined || disposed) return;
    sending = true;
    try {
      // A batch dropped or a saver disposed while waiting is no longer this loop's to handle.
      const gone = (head: (typeof queue)[number]) => disposed || queue[0] !== head;
      while (!disposed && queue.length > 0) {
        const head = queue[0]!;
        let answer: ChangeResponse;
        try {
          if (!head.request) {
            await outbox.prepare(head.batch);
            if (gone(head)) continue;
            const request = head.request ?? outbox.write(head.batch, 0);
            if (!request) {
              queue.shift();
              outbox.skipped(head.batch);
              update();
              continue;
            }
            head.request = request;
            outbox.sent(head.batch);
          }
          answer = checked(await outbox.send(head.request));
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          if (gone(head)) continue;
          if (error.status === 409 && head.request?.expectedRevision !== undefined) {
            head.request = undefined;
            outbox.outdated(head.batch);
          } else if (passing(error)) {
            held = error.status === 403 ? "blocked" : "offline";
            waitAndSend();
            update();
            break;
          } else {
            const lost = queue.splice(0, ofTheBatch(error) ? 1 : queue.length).map(({ batch }) => batch);
            // The server has answered, so whatever stays need not wait.
            held = undefined;
            failures = 0;
            answerAwaiting("lost");
            outbox.refused(error, lost);
            update();
          }
          continue;
        }
        if (gone(head)) continue;
        queue.shift();
        held = undefined;
        failures = 0;
        outbox.saved(head.batch, answer);
        update();
      }
    } finally {
      sending = false;
    }
  }

  function retryNow(): void {
    stopWaiting();
    held = undefined;
    failures = 0;
    outbox.changed();
    send();
  }

  /** As the page is hidden, which may be its end: sends what fits, never a batch without those before it. */
  function flush(): void {
    let room = KEEPALIVE_LIMIT;
    for (const [ahead, entry] of queue.entries()) {
      const request = entry.request ?? outbox.write(entry.batch, ahead);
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
      return held ?? "saving";
    },
    batches: () => queue.map(({ batch }) => batch),
    add(batch) {
      queue.push({ batch });
      listen();
      send();
    },
    drop() {
      const lost = queue.map(({ batch }) => batch);
      queue = [];
      if (lost.length > 0) answerAwaiting("lost");
      update();
      return lost;
    },
    dispose() {
      disposed = true;
      stopWaiting();
      listen();
      answerAwaiting("lost");
    },
    settled() {
      if (queue.length === 0) return Promise.resolve("saved");
      if (held) return Promise.resolve("held");
      return new Promise((resolve) => awaiting.push(resolve));
    },
  };
}
