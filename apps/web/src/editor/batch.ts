// A change on its way to the server, and what the queued ones make of the model meanwhile.
import { applyBatch, planReversal } from "@strata/core";
import type { Conflict, Graph, Operation } from "@strata/core";
import type { ApiError } from "../api/client.ts";
import { fits } from "./batchSize.ts";
import { effectsOf } from "./history.ts";
import type { Entry, Part, Waiting } from "./history.ts";

export interface Batch extends Waiting {
  batchId: string;
  summary: string;
  /** Who it is recorded as, "You" when absent. */
  author?: "Assistant";
  operations: Operation[];
  /** The history entry this batch makes, or adds to. */
  entry: Entry;
  part: Part;
  /** For an undo or a redo, the entry it takes back. */
  source?: Entry;
  /** And which of the two it is. */
  verb?: string;
  /** Set once the server may have it: how many models had been taken from the server by then. */
  sentAfter?: number;
  /** What stands in the way of an undo or a redo that has not been sent. */
  conflicts: Conflict[];
  /** Set for an undo or a redo that has grown, planned again, to more than the server takes. */
  tooLarge?: boolean;
  /** Puts the history back as it was before this batch, which the server refused and is never going to have. */
  revert(error: ApiError): void;
  answer(conflicts: Conflict[] | null): void;
  /** Tells whoever waits for the answer that none is coming. */
  abandon(error: Error): void;
}

export const isSent = ({ sentAfter }: Batch) => sentAfter !== undefined;

/**
 * The server's graph with every unconfirmed batch applied to it again, in order. Each batch is brought up to date on the
 * way: what it is expected to do, and for an undo or a redo still to be sent, what it is to say.
 */
export function replay(server: Graph, batches: readonly Batch[]): Graph {
  let graph = server;
  for (const batch of batches) {
    // An undo or redo still to be sent is planned again, so that it overwrites nothing that is new.
    if (batch.source && batch.sentAfter === undefined) {
      const plan = planReversal(graph, effectsOf(batch.source));
      batch.conflicts = plan.conflicts;
      batch.tooLarge = plan.conflicts.length === 0 && !fits(plan.operations);
      batch.operations = plan.conflicts.length > 0 || batch.tooLarge ? [] : plan.operations;
    }
    // One that no longer applies stays off the screen but in the queue, for the server to decide: it may have the
    // batch already.
    const result = applyBatch(graph, batch.operations);
    if (!result.ok) continue;
    graph = result.graph;
    // Once sent, the graph may include the batch already, and applying it again says nothing of what it did.
    if (batch.sentAfter === undefined) batch.part.effects = result.effects;
  }
  return graph;
}
