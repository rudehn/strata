// A conversation with a language model that uses tools. It knows nothing about what the tools are for.
import { agentFor } from "./converse.ts";
import type { Agent } from "./converse.ts";
import type { AgentConfig } from "./config.ts";
import { setupFor } from "./provider.ts";

export type { ToolResult } from "./client.ts";
export { readAgentConfig } from "./config.ts";
export type { AgentConfig } from "./config.ts";
export { ToolError } from "./converse.ts";
export type { Agent, Tool } from "./converse.ts";
export { InvalidConversation } from "./history.ts";

export function createAgent(config: AgentConfig, options?: { maxRounds?: number }): Agent {
  return agentFor(setupFor(config), options);
}
