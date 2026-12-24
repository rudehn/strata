// The model as this tab knows the server to have it, and what each answer says about that.
import { applyBatch } from "@strata/core";
import type { Graph, ModelDocument, Operation } from "@strata/core";
import { graphOf } from "./graph.ts";

export interface ServerCopy {
  /** The model as the server last gave it, plus the batches it has confirmed since. */
  readonly graph: Graph;
  readonly revision: number;
  /** Set when the server is known to hold changes that the graph lacks. */
  readonly stale: boolean;
  /** How many models have been taken from the server. */
  readonly reads: number;
  /** The server has something this copy may not. */
  doubt(): void;
  /**
   * Looks at a model as read from the server, which was asked for when `known` was the latest revision. "ignored": it is
   * out of date and says nothing. "kept": the copy stays as it is. "taken": the copy is now this model.
   */
  offer(
    model: ModelDocument,
    known: number,
    queue: { gone: boolean; anySent: boolean; laterSent: boolean },
  ): "ignored" | "kept" | "taken";
  /**
   * Takes in a batch the server has confirmed. False if a model read since it was sent has brought it in already, so
   * that the copy stays as it is.
   * @param sentAfter How many models had been taken when the batch was sent.
   */
  confirm(operations: Operation[], revision: number, sentAfter: number): boolean;
}

export function createServerCopy(document: ModelDocument): ServerCopy {
  let graph = graphOf(document);
  let revision = document.revision;
  let stale = false;
  let reads = 0;
  return {
    get graph() {
      return graph;
    },
    get revision() {
      return revision;
    },
    get stale() {
      return stale;
    },
    get reads() {
      return reads;
    },
    doubt() {
      stale = true;
    },
    offer(model, known, { gone, anySent, laterSent }) {
      // An older model than is known was overtaken on its way. If nothing newer came in meanwhile and nothing is on its
      // way to the server, it is the server that has gone back, as it does when restored from a backup.
      if (model.revision < revision && (known !== revision || anySent)) return "ignored";
      if (!gone && !stale && model.revision === revision) return "kept";
      // Only a page that was hidden and lived on has sent more than the batch at the head. The server may have them all,
      // and applying them again could bring back what a later one removed. Their replies will tell; read after those.
      if (laterSent) {
        stale = true;
        return "kept";
      }
      graph = graphOf(model);
      revision = model.revision;
      stale = false;
      reads += 1;
      return "taken";
    },
    confirm(operations, confirmed, sentAfter) {
      // Only a model read since the batch set off can have brought it in already.
      if (confirmed <= revision && reads > sentAfter) return false;
      const result = applyBatch(graph, operations);
      if (result.ok) graph = result.graph;
      stale ||= confirmed !== revision + 1 || !result.ok;
      revision = Math.max(revision, confirmed);
      return true;
    },
  };
}
