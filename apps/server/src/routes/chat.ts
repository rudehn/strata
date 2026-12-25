// The chat about a model: the conversation comes with each request, and the answer is streamed back. It changes nothing
// in the model.
import { InvalidConversation, ToolError } from "@strata/agent";
import type { Agent, Tool } from "@strata/agent";
import { proposalSchema } from "@strata/core";
import type { ChatRequest, ProposalUpdate } from "@strata/core";
import { Hono } from "hono";
import { z } from "zod";
import { HttpError } from "../errors.ts";
import type { ModelStore } from "../store/modelStore.ts";
import { createWorkspace, INSTRUCTIONS, strataTools } from "../tools/index.ts";
import { noteText } from "./chatNote.ts";
import { modelId, noSuchModel, parseBody } from "./request.ts";

// The messages are checked by the agent, which knows what a message is.
const chatSchema: z.ZodType<ChatRequest> = z.strictObject({
  messages: z.array(z.unknown()),
  proposal: proposalSchema.nullable(),
});

/**
 * An error by its name and code alone: its message and the rest of it can quote what was said, what a tool was given
 * or what it found.
 */
function kindOf(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const { code } = error as { code?: unknown };
  return typeof code === "string" ? `${error.name} (${code})` : error.name;
}

/** The tool, with a fault of its own logged. A mistake in the call is the language model's to put right. */
const logged = (tool: Tool): Tool => ({
  ...tool,
  async run(input, signal) {
    try {
      return await tool.run(input, signal);
    } catch (error) {
      if (!(error instanceof ToolError)) console.error(`Chat tool ${tool.name} failed: ${kindOf(error)}.`);
      throw error;
    }
  },
});

/** @param stopping aborts when the server is told to stop, which ends the answers under way. */
export function chatRoutes(store: ModelStore, agent: Agent, stopping?: AbortSignal): Hono {
  return new Hono().post("/models/:id/chat", async (c) => {
    const id = modelId(c);
    if (!(await store.read(id))) throw noSuchModel();
    const { messages, proposal } = await parseBody(c, chatSchema);

    // Set before the first round, and so before any tool can change the proposal.
    let send: (name: string, data: unknown) => void = () => {};
    const workspace = createWorkspace(store, id, proposal, (changed, revision) => {
      send("proposal", { proposal: changed, revision } satisfies ProposalUpdate);
    });

    const leaving = c.req.raw.signal;
    try {
      return await agent.converse({
        instructions: INSTRUCTIONS,
        messages,
        tools: strataTools(workspace).map(logged),
        signal: stopping ? AbortSignal.any([leaving, stopping]) : leaving,
        noteText,
        onFailure: ({ kind, code }) => console.error(`Chat failed: ${kind}${code === undefined ? "" : ` (${code})`}.`),
        start: (extra) => {
          send = extra;
        },
      });
    } catch (error) {
      if (error instanceof InvalidConversation) throw new HttpError(400, "malformed", error.message);
      console.error(`Chat failed: ${kindOf(error)}.`);
      throw new HttpError(500, "internal", "Something went wrong on the server.");
    }
  });
}
