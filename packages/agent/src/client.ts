// The browser's half of a conversation: the messages it keeps and shows, and reading an answer as it arrives. It takes
// nothing from the server's half, so a web app that imports it carries no provider code.
import { DefaultChatTransport, readUIMessageStream } from "ai/ui";
import type { UIMessage, UIMessageChunk } from "ai/ui";

/** What a tool gives back. The language model gets `text` alone; people get the rest. */
export interface ToolResult {
  title: string;
  text: string;
  links?: { kind: string; id: string; name: string }[];
}

export type FailureKind = "unreachable" | "key" | "credit" | "busy" | "refused" | "too-long" | "no-model" | "failed";

/** Why there is no whole answer. `code` is an HTTP status or an error's type, and never any of what was said. */
export interface Failure {
  kind: FailureKind;
  code?: string | number;
}

export type Part =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string; done: boolean }
  | {
      type: "step";
      id: string;
      tool: string;
      input: unknown;
      state: "running" | "done" | "failed";
      result?: ToolResult;
      error?: string;
    };

/** `raw` is what goes back to the server and is kept. It is opaque to the app. */
export interface Message {
  id: string;
  role: "user" | "assistant";
  raw: unknown;
  parts: Part[];
  tokens?: { in: number; out: number };
  atLimit?: boolean;
}

/** What the server notes on an answer. */
export interface AnswerMetadata {
  tokens?: { in: number; out: number };
  atLimit?: boolean;
}

export class AnswerFailed extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(`No whole answer: ${failure.kind}.`);
    this.name = "AnswerFailed";
    this.failure = failure;
  }
}

function partsOf(message: UIMessage): Part[] {
  return message.parts.flatMap((part): Part[] => {
    if (part.type === "text") return part.text === "" ? [] : [{ type: "text", text: part.text }];
    if (part.type === "reasoning") {
      const done = part.state !== "streaming";
      // A block of thinking that is over and was never shown says nothing to anyone.
      return done && part.text === "" ? [] : [{ type: "thinking", text: part.text, done }];
    }
    if (!("toolCallId" in part)) return [];
    const step = {
      type: "step" as const,
      id: part.toolCallId,
      tool: part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length),
      input: part.input,
    };
    if (part.state === "output-available") return [{ ...step, state: "done", result: part.output as ToolResult }];
    if (part.state === "output-error") return [{ ...step, state: "failed", error: part.errorText }];
    return [{ ...step, state: "running" }];
  });
}

function messageOf(raw: UIMessage): Message {
  const { tokens, atLimit } = (raw.metadata ?? {}) as AnswerMetadata;
  return {
    id: raw.id,
    role: raw.role === "user" ? "user" : "assistant",
    raw,
    parts: partsOf(raw),
    ...(tokens && { tokens }),
    ...(atLimit && { atLimit }),
  };
}

export function userMessage(id: string, text: string, note?: unknown): Message {
  const noted = note === undefined ? [] : [{ type: "data-note" as const, data: note }];
  return messageOf({ id, role: "user", parts: [{ type: "text", text }, ...noted] });
}

/** A message again from its `raw`, as it was kept. Throws a TypeError for anything else. */
export function restore(raw: unknown): Message {
  const { id, role, parts } = (raw ?? {}) as Partial<UIMessage>;
  if (typeof id !== "string" || (role !== "user" && role !== "assistant") || !Array.isArray(parts)) {
    throw new TypeError("This is not a message that was kept.");
  }
  return messageOf(raw as UIMessage);
}

/** The SDK reads its own event stream only inside its transport. */
class EventStream extends DefaultChatTransport<UIMessage> {
  chunks(body: ReadableStream<Uint8Array>): ReadableStream<UIMessageChunk> {
    return this.processResponseStream(body);
  }
}

const cutOff = (): Failure => ({ kind: "failed", code: "cut-off" });

/** The answer as it grows. Throws AnswerFailed with a Failure when it breaks off or fails. */
export async function* readAnswer(
  response: Response,
  onExtra: (name: string, data: unknown) => void,
): AsyncIterable<Message> {
  if (!response.ok || !response.body) {
    throw new AnswerFailed({ kind: response.status === 413 ? "too-long" : "failed", code: response.status });
  }

  let failure: Failure | undefined;
  let finished = false;
  const watch = new TransformStream<UIMessageChunk, UIMessageChunk>({
    transform(chunk, controller) {
      // The server says what failed in the error's text. What came before it is still given.
      if (chunk.type === "error") failure = JSON.parse(chunk.errorText) as Failure;
      else if (chunk.type.startsWith("data-") && "data" in chunk) onExtra(chunk.type.slice("data-".length), chunk.data);
      else {
        finished ||= chunk.type === "finish";
        controller.enqueue(chunk);
      }
    },
  });
  const chunks = new EventStream().chunks(response.body).pipeThrough(watch);

  // A stream that breaks only ends this one, after all it had: it is told apart by not having finished.
  for await (const message of readUIMessageStream({ stream: chunks })) yield messageOf(message);
  if (failure || !finished) throw new AnswerFailed(failure ?? cutOff());
}
