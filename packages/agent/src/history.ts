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

// Everything is rebuilt from the keys named here, and whatever else was sent is left behind: the SDK reads more of a
// message than this, such as ready-made tool results with files it would then fetch, and an OpenAI-compatible server is
// sent whatever is noted for it.
const signed = z.object({ thoughtSignature: z.string().optional() }).optional();
const metadata = z
  .object({
    anthropic: z
      .object({
        signature: z.string().optional(),
        redactedData: z.string().optional(),
        caller: z.object({ type: z.string(), toolId: z.string().optional() }).optional(),
      })
      .optional(),
    openaiCompatible: signed,
    "openai-compatible": signed,
    google: signed,
  })
  .optional();

const text = z.object({
  type: z.literal("text"),
  text: z.string(),
  state: z.enum(["streaming", "done"]).optional(),
  providerMetadata: metadata,
});
const reasoning = text.extend({ type: z.literal("reasoning") });
const stepStart = z.object({ type: z.literal("step-start") });
// What a provider says of its own answer. Nothing reads it back, so it is taken and left out.
const custom = z.object({ type: z.literal("custom") });
const note = z.object({ type: z.literal("data-note"), data: z.unknown() });

const call = z.object({
  type: z.string().regex(/^(tool-.+|dynamic-tool)$/),
  toolCallId: z.string(),
  toolName: z.string().optional(),
  // A call that the provider runs itself is none of ours.
  providerExecuted: z.literal(false).optional(),
  input: z.unknown(),
  callProviderMetadata: metadata,
  resultProviderMetadata: metadata,
});
const toolPart = z.discriminatedUnion("state", [
  call.extend({ state: z.literal("input-streaming") }),
  call.extend({ state: z.literal("input-available") }),
  call.extend({ state: z.literal("output-available"), output: z.object({ text: z.string() }) }),
  call.extend({ state: z.literal("output-error"), errorText: z.string() }),
]);
const namedCall = toolPart.refine((part) => part.type !== "dynamic-tool" || part.toolName !== undefined);

const isBlank = (value: string) => value.trim() === "";

// No other part is taken. A file, above all, would have the provider fetch an address of the sender's choosing.
const personsMessage = z.object({
  role: z.literal("user"),
  id: z.string(),
  parts: z
    .array(z.union([text, note]))
    .refine((parts) => parts.some((part) => part.type === "text" && !isBlank(part.text)), "A message needs text."),
});
const answer = z.object({
  role: z.literal("assistant"),
  id: z.string(),
  parts: z.array(z.union([text, reasoning, custom, stepStart, namedCall])),
});
const conversation = z
  .array(z.discriminatedUnion("role", [personsMessage, answer]))
  .refine((messages) => messages.at(-1)?.role === "user", "The last message must be the person's.");

type AnswerPart = z.infer<typeof answer>["parts"][number];

/** Whether a part of an answer can be said again: an answer that was cut off has some that cannot. */
function isWhole(part: AnswerPart): boolean {
  if (part.type === "custom") return false;
  // Anthropic refuses text that is blank.
  if ("text" in part && part.type === "text") return !isBlank(part.text);
  // Thinking that was cut off has no signature, without which it is not taken back.
  if ("text" in part) return part.state !== "streaming";
  if ("toolCallId" in part) return part.state === "output-available" || part.state === "output-error";
  return true;
}

/**
 * Stands for an input of null. The SDK takes a failed call's null for no input at all, though it sends the language
 * model the null itself as the answer is made, so the null is put back afterwards.
 */
const NULL_INPUT = {};

/** One round of an answer, as far as it can be said again. */
function wholeRound(round: AnswerPart[]): AnswerPart[] {
  const whole = round.filter(isWhole).map((part) => {
    if (!("toolCallId" in part) || part.state !== "output-error") return part;
    if (part.input === null) return { ...part, input: NULL_INPUT };
    // A call whose input could not be read was sent back to the language model with an empty one.
    return typeof part.input === "object" ? part : { ...part, input: {} };
  });
  // A round with no words and no call left says nothing: thinking alone, above all, may not make up a turn.
  return whole.some((part) => part.type === "text" || "toolCallId" in part) ? whole : [];
}

function wholeParts(parts: AnswerPart[]): AnswerPart[] {
  const rounds: AnswerPart[][] = [[]];
  for (const part of parts) {
    if (part.type === "step-start") rounds.push([]);
    rounds.at(-1)!.push(part);
  }
  return rounds.flatMap(wholeRound);
}

const withNulls = (message: ModelMessage): ModelMessage =>
  message.role !== "assistant" || typeof message.content === "string"
    ? message
    : {
        ...message,
        content: message.content.map((part) =>
          part.type === "tool-call" && part.input === NULL_INPUT ? { ...part, input: null } : part,
        ),
      };

/** The tools' answers as the language model was given them, also of a tool that there no longer is. */
export const toldText = ({ output }: { output: unknown }) => ({
  type: "text" as const,
  value: (output as { text: string }).text,
});

export async function modelMessages(messages: unknown, noteText: (note: unknown) => string): Promise<ModelMessage[]> {
  const checked = conversation.safeParse(messages);
  // Zod's account of what is wrong names places and kinds, and quotes nothing that was said.
  if (!checked.success) throw new InvalidConversation(z.prettifyError(checked.error));

  // As parsed, which is rebuilt from the known keys. A tool's input, above all, is kept as it is.
  const whole = checked.data.map((message) => ({
    ...message,
    parts:
      message.role === "assistant"
        ? wholeParts(message.parts)
        : message.parts.filter((part) => part.type !== "text" || !isBlank(part.text)),
  })) as UIMessage[];
  const tools: ToolSet = Object.fromEntries(
    whole
      .flatMap((message) => message.parts)
      .filter((part) => "toolCallId" in part)
      .map((part) => [
        part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length),
        tool({ inputSchema: z.unknown(), toModelOutput: toldText }),
      ]),
  );
  const converted = await convertToModelMessages(whole, {
    tools,
    convertDataPart: (part) => {
      const told = noteText(part.data);
      return isBlank(told) ? undefined : { type: "text", text: told };
    },
  });
  return converted.map(withNulls);
}
