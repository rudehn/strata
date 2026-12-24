import type { Tool } from "@strata/agent";
import { z } from "zod";
import type { Workspace } from "./workspace.ts";

export function clearProposal(workspace: Workspace): Tool {
  return {
    name: "clear_proposal",
    description:
      "Empties the open proposal, to start it again or to drop it. It takes back everything proposed so far, so use " +
      "it only when the person asks, to replace a proposal that no longer fits, or to keep something that is proposed " +
      "for removal, after which propose the rest again.",
    input: z.strictObject({}),
    run: () =>
      workspace.use((view) => {
        if (!view.proposal) return { title: "Cleared the proposal", text: "There is no open proposal." };
        workspace.propose(view, null, view.base);
        return { title: "Cleared the proposal", text: "The proposal is empty now." };
      }),
  };
}
