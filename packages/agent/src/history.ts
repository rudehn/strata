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
const personsPart = z.union([text, note]);
const answerPart = z.union([text, reasoning, custom, stepStart, namedCall]);
// A message but for what its parts are, which are checked one by one.
const message = z.object({ role: z.enum(["user", "assistant"]), id: z.string(), parts: z.array(z.unknown()) });

// Enough for any place and reason.
const LONGEST_REFUSAL = 200;

const refused = (at: string, what: string) => new InvalidConversation(`${at}: ${what}`.slice(0, LONGEST_REFUSAL));

function checked<T>(schema: z.ZodType<T>, value: unknown, at: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  // Zod's account of what is wrong names places and kinds, and quotes nothing that was said.
  const [issue] = result.error.issues;
  throw refused([at, ...issue!.path.map(String)].join("."), issue!.message);
}

/**
 * The messages as far as they are known, or a refusal at the first thing wrong. One by one, because a schema of the
 * whole collects what is wrong with every part, which one request can make millions of.
 */
function conversationOf(messages: unknown) {
  if (!Array.isArray(messages)) throw refused("messages", "Expected a list.");
  const found = messages.map((each: unknown, index) => {
    const at = `messages.${index}`;
    const { role, id, parts } = checked(message, each, at);
    const partsOf = <T>(schema: z.ZodType<T>) =>
      parts.map((part, number) => checked(schema, part, `${at}.parts.${number}`));
    if (role === "assistant") return { role, id, parts: partsOf(answerPart) };
    const said = partsOf(personsPart);
    if (!said.some((part) => part.type === "text" && !isBlank(part.text))) throw refused(at, "A message needs text.");
    return { role, id, parts: said };
  });
  if (found.at(-1)?.role !== "user") throw refused("messages", "The last message must be the person's.");
  return found;
}

type AnswerPart = z.infer<typeof answerPart>;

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
  const conversation = conversationOf(messages);

  // As parsed, which is rebuilt from the known keys. A tool's input, above all, is kept as it is.
  const whole = conversation.map((message) => ({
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
