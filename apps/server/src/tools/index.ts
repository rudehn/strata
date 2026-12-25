// What the language model can do with the open model. MCP will offer the same list later.
import type { Tool } from "@strata/agent";
import { clearProposal } from "./clearProposal.ts";
import { describeModel } from "./describeModel.ts";
import { openLayer } from "./openLayer.ts";
import { proposeChanges } from "./proposeChanges.ts";
import { read } from "./read.ts";
import { search } from "./search.ts";
import type { Workspace } from "./workspace.ts";

export { INSTRUCTIONS } from "./instructions.ts";
export { createWorkspace } from "./workspace.ts";
export type { Workspace } from "./workspace.ts";

export function strataTools(workspace: Workspace): Tool[] {
  return [
    describeModel(workspace),
    openLayer(workspace),
    search(workspace),
    read(workspace),
    proposeChanges(workspace),
    clearProposal(workspace),
  ];
}
