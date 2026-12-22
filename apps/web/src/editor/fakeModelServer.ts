// A stand-in for the server in the editor's tests: one model that takes changes as the real one does.
import { applyBatch, batchSchema, emptyGraph } from "@strata/core";
import type { ChangeRequest, ChangeResponse, Graph, ModelDocument } from "@strata/core";
import { ApiError } from "../api/client.ts";
import type { EditorApi } from "./store.ts";

export const MODEL = "10000000-0000-4000-8000-000000000000";

const unreachable = () => new ApiError(0, "network", "Cannot reach the server.");

export function modelServer(initial: Graph = emptyGraph("Shop")) {
  let graph = initial;
  let revision = 0;
  const applied = new Map<string, ChangeResponse>();
  /** The batches that changed the model, in order. */
  const log: ChangeRequest[] = [];
  const state = { deleted: false };

  const document = (): ModelDocument =>
    structuredClone({
      id: MODEL,
      name: graph.name,
      description: graph.description,
      revision,
      nodes: [...graph.nodes.values()],
      edges: [...graph.edges.values()],
    });

  function change(request: ChangeRequest): ChangeResponse {
    if (state.deleted) throw new ApiError(404, "not-found", "There is no such model.");
    const repeated = applied.get(request.batchId);
    if (repeated !== undefined) return structuredClone(repeated);
    if (request.expectedRevision !== undefined && request.expectedRevision !== revision) {
      throw new ApiError(409, "stale", "The model has changed.");
    }
    if (!batchSchema.safeParse(request.operations).success) throw new ApiError(400, "malformed", "Bad request.");
    const result = applyBatch(graph, request.operations);
    if (!result.ok) throw new ApiError(422, result.error.code, result.error.message, result.error.index);
    graph = result.graph;
    revision += 1;
    const answer = { revision, effects: result.effects };
    applied.set(request.batchId, answer);
    log.push(structuredClone(request));
    return structuredClone(answer);
  }

  /** One browser tab's way to the server. */
  function client() {
    const tab = {
      /** Nothing gets there. */
      offline: false,
      /** How many of the coming replies get lost, after the server has done its part. */
      loseReplies: 0,
      /** Refuses the next change with this, without applying it. */
      refuse: undefined as ApiError | undefined,
      /** Keepalive changes arrive at once, in the order sent. A browser does not promise any order. */
      keepaliveInOrder: false,
      /** How long each request takes, in milliseconds. */
      delay: () => 0,
      /** Every change the tab has tried to send. */
      sent: [] as { request: ChangeRequest; keepalive: boolean }[],
      reads: 0,
      api: undefined as unknown as EditorApi,
    };
    // With no delay there is no timer either, so that waiting for a promise alone brings the answer.
    const travel = () => {
      const delay = tab.delay();
      return delay > 0 ? new Promise<void>((resolve) => setTimeout(resolve, delay)) : Promise.resolve();
    };
    tab.api = {
      async getModel() {
        tab.reads += 1;
        // Read as the request arrives, so that the answer can be out of date by the time it gets back.
        const read = document();
        await travel();
        if (tab.offline) throw unreachable();
        if (state.deleted) throw new ApiError(404, "not-found", "There is no such model.");
        return read;
      },
      async changeModel(_id, request, options) {
        tab.sent.push({ request: structuredClone(request), keepalive: options?.keepalive ?? false });
        if (!(options?.keepalive && tab.keepaliveInOrder)) await travel();
        if (tab.offline) throw unreachable();
        const refusal = tab.refuse;
        tab.refuse = undefined;
        if (refusal) throw refusal;
        const answer = change(request);
        if (tab.loseReplies > 0) {
          tab.loseReplies -= 1;
          throw unreachable();
        }
        return answer;
      },
    };
    return tab;
  }

  return {
    state,
    log,
    client,
    document,
    change,
    get graph() {
      return graph;
    },
    get revision() {
      return revision;
    },
  };
}
