// Asks for layouts, of the worker where ELK is needed. The worker, and with it ELK, is fetched when first asked for.
import { arrange, needsEngine } from "@strata/layout";
import type { LayoutInput, LayoutKind, Places } from "@strata/layout";
import type { Answer, Message } from "./layoutWorker.ts";

export interface LayoutClient {
  /** Null once another has been asked for or `stop` called. Rejects if the engine cannot be loaded or fails. */
  run(input: LayoutInput, kind: LayoutKind): Promise<Places | null>;
  stop(): void;
  /** How many runs that needed the engine have failed since one of them last came through. */
  readonly failures: number;
}

// How long a loaded worker has to answer for a run that is no longer wanted before it is ended: a call of the engine
// cannot be interrupted, and a new worker is sooner than a long one. One that is still loading is waited for, as ending
// it would start the download of the engine over.
const PATIENCE = 300;

/** The last run asked for, and how its promise is settled. Settling it a second time does nothing. */
interface Wanted {
  message: Extract<Message, { id: number }>;
  resolve: (places: Places | null) => void;
  reject: (error: Error) => void;
}

const startWorker = () => new Worker(new URL("./layoutWorker.ts", import.meta.url), { type: "module" });

export function createLayoutClient(start: () => Worker = startWorker): LayoutClient {
  let worker: Worker | undefined;
  /** Whether it has said that it has loaded. */
  let ready = false;
  let wanted: Wanted | undefined;
  let lastId = 0;
  let failures = 0;
  /**
   * The runs the worker has been sent and not answered, each with the timer that ends the worker over it, once it is no
   * longer wanted. Each has one of its own, as the patience with a run is counted from when that one was given up.
   */
  const unanswered = new Map<number, ReturnType<typeof setTimeout> | undefined>();

  /** Ends the worker, if there is one. */
  function end() {
    worker?.terminate();
    worker = undefined;
    ready = false;
    for (const ending of unanswered.values()) clearTimeout(ending);
    unanswered.clear();
  }

  function overdue() {
    const waiting = wanted && unanswered.has(wanted.message.id) ? wanted : undefined;
    end();
    if (waiting) send(waiting);
  }

  /** Has the worker ended if, once loaded, it stays busy with what is no longer wanted. */
  function watch() {
    if (!ready) return;
    for (const [id, ending] of unanswered) {
      if (id !== wanted?.message.id && ending === undefined) unanswered.set(id, setTimeout(overdue, PATIENCE));
    }
  }

  function started(): Worker {
    const own = start();
    own.onmessage = ({ data }: MessageEvent<Answer>) => {
      // What an ended worker had already sent may still arrive.
      if (own !== worker) return;
      if ("ready" in data) {
        ready = true;
      } else {
        clearTimeout(unanswered.get(data.id));
        unanswered.delete(data.id);
        if (data.id === wanted?.message.id) {
          if ("error" in data) wanted.reject(new Error(data.error));
          else wanted.resolve(data.places);
        }
      }
      watch();
    };
    // Its file could not be loaded, or something in it was thrown and not caught. It is of no further use.
    own.onerror = () => {
      if (own !== worker) return;
      if (wanted && unanswered.has(wanted.message.id)) {
        wanted.reject(new Error("The layout engine could not be loaded, or stopped"));
      }
      end();
    };
    return own;
  }

  function send({ message, reject }: Wanted) {
    try {
      worker ??= started();
      worker.postMessage(message);
      unanswered.set(message.id, undefined);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
    watch();
  }

  /** Gives up the last run, which the worker may be at. */
  function giveUp() {
    wanted?.resolve(null);
    wanted = undefined;
  }

  const tellToStop = () => worker?.postMessage({ stop: true } satisfies Message);

  return {
    run(input, kind) {
      giveUp();
      const id = ++lastId;
      return new Promise((resolve, reject) => {
        const run: Wanted = { message: { id, input, kind }, resolve, reject };
        wanted = run;
        if (needsEngine(input, kind)) {
          // Counted here, where it is known which runs the engine was asked for. Null is a run given up, which tells
          // nothing of the engine.
          run.resolve = (places) => {
            if (places) failures = 0;
            resolve(places);
          };
          run.reject = (error) => {
            failures += 1;
            reject(error);
          };
          send(run);
          return;
        }
        tellToStop();
        watch();
        arrange(input, kind, null, () => wanted !== run).then(resolve, reject);
      });
    },
    stop() {
      giveUp();
      tellToStop();
      watch();
    },
    get failures() {
      return failures;
    },
  };
}
