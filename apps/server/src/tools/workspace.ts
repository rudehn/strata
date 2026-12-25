// The open model with the open proposal, for one answer.
import { standingOf } from "@strata/core";
import type { Graph, Proposal } from "@strata/core";
import { ToolError } from "@strata/agent";
import type { ModelStore } from "../store/modelStore.ts";
import { namesOf } from "./names.ts";
import type { Names } from "./names.ts";

/** The model as the tools see it: as it would be with the open proposal. */
export interface View {
  /** As stored. */
  base: Graph;
  /** With the proposal, or as stored if there is none or it no longer fits. */
  graph: Graph;
  revision: number;
  proposal: Proposal | null;
  /** Why the proposal is not shown, if it no longer fits. */
  broken: string | null;
  /** Whether the proposal adds or changes this node or connection, or for "" the model's name or description. */
  proposed(id: string): boolean;
  names: Names;
}

export interface Workspace {
  /**
   * Runs on the model as it is now. What it does, it does at once, so that two calls made together cannot undo each
   * other's changes to the proposal.
   */
  use<T>(run: (view: View) => T): Promise<T>;
  /**
   * Puts another proposal in the open one's place, and gives the view with it. `graph` is what it makes of the model
   * of the view it was made from.
   */
  propose(view: View, proposal: Proposal | null, graph: Graph): View;
}

function viewOf(base: Graph, revision: number, proposal: Proposal | null, graph: Graph, broken: string | null): View {
  const marked = new Set(
    (broken === null ? (proposal?.operations ?? []) : []).flatMap((operation) => {
      if (operation.op === "addNode") return [operation.node.id];
      if (operation.op === "addEdge") return [operation.edge.id];
      if (operation.op === "updateModel") return [""];
      return operation.op === "updateNode" || operation.op === "updateEdge" ? [operation.id] : [];
    }),
  );
  // Sorting the ids of a large model takes a moment, which a call that names nothing need not spend.
  let names: Names | undefined;
  return {
    base,
    graph,
    revision,
    proposal,
    broken,
    proposed: (id) => marked.has(id),
    get names() {
      return (names ??= namesOf(graph, base));
    },
  };
}

export function createWorkspace(
  store: Pick<ModelStore, "read">,
  modelId: string,
  proposal: Proposal | null,
  onProposal: (proposal: Proposal | null, revision: number) => void,
): Workspace {
  let open = proposal;
  // How a proposal stands takes up to a fifth of a second to work out, so it is kept until either side changes.
  let view: View | undefined;

  function current(base: Graph, revision: number): View {
    if (view?.base === base && view.proposal === open) return view;
    const standing = open && standingOf(base, open);
    view =
      standing?.state === "broken"
        ? viewOf(base, revision, open, base, standing.reason)
        : viewOf(base, revision, open, standing?.graph ?? base, null);
    return view;
  }

  return {
    async use(run) {
      const stored = await store.read(modelId);
      if (!stored) throw new ToolError("This model is not there any more.");
      return run(current(stored.graph, stored.revision));
    },
    propose(from, next, graph) {
      open = next;
      view = viewOf(from.base, from.revision, next, graph, null);
      onProposal(next, from.revision);
      return view;
    },
  };
}
