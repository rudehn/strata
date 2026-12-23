// What the app sends back of a conversation, checked and made into what the language model is asked with.
import { convertToModelMessages, tool } from "ai";
import type { ModelMessage, ToolSet, UIMessage } from "ai";
import { z } from "zod";

export class InvalidConversation extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidConversation";
  }
}

const metadata = z.record(z.string(), z.record(z.string(), z.unknown())).optional();
const text = z.object({
  type: z.literal("text"),
  text: z.string(),
  state: z.string().optional(),
  providerMetadata: metadata,
});
const reasoning = text.extend({ type: z.literal("reasoning") });
const stepStart = z.object({ type: z.literal("step-start") });
// What a provider says of its own answer, which is for it alone to read.
const custom = z.object({
  type: z.literal("custom"),
  kind: z.templateLiteral([z.string(), ".", z.string()]),
  providerMetadata: metadata,
});
const note = z.object({ type: z.literal("data-note"), data: z.unknown() });

const call = z.looseObject({
  type: z.string().regex(/^(tool-.+|dynamic-tool)$/),
  toolCallId: z.string(),
  toolName: z.string().optional(),
  providerExecuted: z.literal(false).optional(),
  callProviderMetadata: metadata,
  resultProviderMetadata: metadata,
});
const toolPart = z.discriminatedUnion("state", [
  call.extend({ state: z.literal("input-streaming") }),
  call.extend({ state: z.literal("input-available") }),
  call.extend({ state: z.literal("output-available"), output: z.looseObject({ text: z.string() }) }),
  call.extend({ state: z.literal("output-error"), errorText: z.string() }),
]);

const namedCall = toolPart.refine((part) => part.type !== "dynamic-tool" || part.toolName !== undefined);

// Nothing else is taken. A file, above all, would have the provider fetch an address of the sender's choosing.
const personsMessage = z.object({
  role: z.literal("user"),
  id: z.string(),
  parts: z
    .array(z.union([text, note]))
    .refine((parts) => parts.some((part) => part.type === "text" && part.text !== ""), "A message needs text."),
});
const answer = z.object({
  role: z.literal("assistant"),
  id: z.string(),
  parts: z.array(z.union([text, reasoning, custom, stepStart, namedCall])),
});
const conversation = z
  .array(z.discriminatedUnion("role", [personsMessage, answer]))
  .refine((messages) => messages.at(-1)?.role === "user", "The last message must be the person's.");

type Part = UIMessage["parts"][number];

/** Whether a part of an answer can be said again: an answer that was cut off has some that cannot. */
function isWhole(part: Part): boolean {
  if (part.type === "text") return part.text !== "";
  // Thinking that was cut off has no signature, without which it is not taken back.
  if (part.type === "reasoning") return part.state !== "streaming";
  if ("toolCallId" in part) return part.state === "output-available" || part.state === "output-error";
  return true;
}

/** One round of an answer, as far as it can be said again. */
function wholeRound(round: Part[]): Part[] {
  const whole = round.filter(isWhole).map((part) => {
    // A call whose input could not be read was sent back to the language model with an empty one.
    const unread = "toolCallId" in part && part.state === "output-error" && typeof part.input !== "object";
    return unread ? { ...part, input: {} } : part;
  });
  // A round with no words and no call left says nothing: thinking alone, above all, may not make up a turn.
  return whole.some((part) => part.type === "text" || "toolCallId" in part) ? whole : [];
}

function wholeParts(parts: Part[]): Part[] {
  const rounds: Part[][] = [[]];
  for (const part of parts) {
    if (part.type === "step-start") rounds.push([]);
    rounds.at(-1)!.push(part);
  }
  return rounds.flatMap(wholeRound);
}

/** The tools' answers as the language model was given them, also of a tool that there no longer is. */
export const toldText = ({ output }: { output: unknown }) => ({
  type: "text" as const,
  value: (output as { text: string }).text,
});

export async function modelMessages(messages: unknown, noteText: (note: unknown) => string): Promise<ModelMessage[]> {
  const checked = conversation.safeParse(messages);
  // Zod's account of what is wrong names places and kinds, and quotes nothing that was said.
  if (!checked.success) throw new InvalidConversation(z.prettifyError(checked.error));

  // The messages as they came, not as parsed, so that nothing of them is lost or reordered.
  const whole = (messages as UIMessage[]).map((message) =>
    message.role === "assistant" ? { ...message, parts: wholeParts(message.parts) } : message,
  );
  const tools: ToolSet = Object.fromEntries(
    whole
      .flatMap((message) => message.parts)
      .filter((part) => "toolCallId" in part)
      .map((part) => [
        part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length),
        tool({ inputSchema: z.unknown(), toModelOutput: toldText }),
      ]),
  );
  return convertToModelMessages(whole, {
    tools,
    convertDataPart: (part) => {
      const told = noteText(part.data);
      return told === "" ? undefined : { type: "text", text: told };
    },
  });
}
