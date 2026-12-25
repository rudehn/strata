// The loop: the language model is asked, the tools it calls are run, and what happens is streamed as it happens.
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateId,
  isStepCount,
  streamText,
  tool,
  toUIMessageStream,
} from "ai";
import type { TextStreamPart, ToolSet, UIMessageChunk } from "ai";
import type { z } from "zod";
import type { AnswerMetadata, Failure, ToolResult } from "./client.ts";
import { failureOf } from "./failure.ts";
import { modelMessages, toldText } from "./history.ts";
import type { Setup } from "./provider.ts";

export interface Tool<Input = unknown> {
  name: string;
  description: string;
  input: z.ZodType<Input>;
  run(input: Input, signal: AbortSignal): Promise<ToolResult>;
}

/** A mistake in a call, which the language model is told in these words so that it can put it right. */
export class ToolError extends Error {
  /** The SDK tells the language model an error as its text. */
  override toString(): string {
    return this.message;
  }
}

export interface Agent {
  /**
   * For people: the language model's name, where what is said goes, such as "Anthropic" or a host name, and whether a
   * key is spent on it.
   */
  about: { model: string; sentTo: string; keyed: boolean };
  /** Checks the messages and answers as text/event-stream. Throws InvalidConversation before anything is sent. */
  converse(options: {
    instructions: string;
    messages: unknown;
    tools: readonly Tool[];
    signal: AbortSignal;
    /** What the person's app noted with a message, as text for the language model: the same text for the same note. */
    noteText(note: unknown): string;
    onFailure(failure: Failure): void;
    /** Called once before the first round, with what sends the app's own data beside the answer. */
    start?(extra: (name: string, data: unknown) => void): void;
  }): Promise<Response>;
}

const MAX_ROUNDS = 25;

const toolSet = (tools: readonly Tool[]): ToolSet =>
  Object.fromEntries(
    tools.map((offered) => [
      offered.name,
      tool({
        description: offered.description,
        inputSchema: offered.input,
        async execute(given, { abortSignal }) {
          try {
            return await offered.run(given, abortSignal!);
          } catch (error) {
            // Anything but a mistake in the call may quote what nobody outside the server should see.
            throw error instanceof ToolError ? error : new ToolError("failed");
          }
        },
        toModelOutput: toldText,
      }),
    ]),
  );

/** Why an answer that the SDK ends like any other is still not a whole one. */
function cutShort(part: Extract<TextStreamPart<ToolSet>, { type: "finish" }>): Failure | undefined {
  switch (part.finishReason) {
    case "content-filter":
      return { kind: "refused" };
    case "length":
      return part.rawFinishReason === "model_context_window_exceeded"
        ? { kind: "too-long" }
        : { kind: "failed", code: "length" };
    // The stream closed before the provider said it was over.
    case "interrupted":
      return { kind: "failed", code: "cut-off" };
    case "error":
      return { kind: "failed" };
    // "other" is a reason of the server's own, such as "eos": the answer did finish, so it is taken as whole.
    default:
      return undefined;
  }
}

export function agentFor(setup: Setup, { maxRounds = MAX_ROUNDS }: { maxRounds?: number } = {}): Agent {
  return {
    about: setup.about,
    async converse(options) {
      const { instructions, messages, tools, signal } = options;
      const history = await modelMessages(messages, (note) => options.noteText(note));
      const offered = toolSet(tools);

      let first: Failure | undefined;
      /** Reports the first failure, and gives it as the text of the stream's error, also for any that follow it. */
      const fail = (failure: Failure) => {
        if (!first) {
          first = failure;
          if (!signal.aborted) options.onFailure(failure);
        }
        return JSON.stringify(first);
      };
      const onError = (error: unknown) => fail(failureOf(error));

      let rounds = 0;
      const tokens = { in: 0, out: 0 };
      let short: Failure | undefined;
      const noteOn = ({ part }: { part: TextStreamPart<ToolSet> }): AnswerMetadata | undefined => {
        if (part.type === "finish-step") {
          rounds += 1;
          tokens.in += part.usage.inputTokens ?? 0;
          tokens.out += part.usage.outputTokens ?? 0;
          return { tokens: { ...tokens } };
        }
        if (part.type !== "finish") return undefined;
        short = cutShort(part);
        // The last round asked for tools and there was no next one to take their answers.
        return part.finishReason === "tool-calls" && rounds >= maxRounds ? { atLimit: true } : undefined;
      };
      const reportShort = new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, controller) {
          controller.enqueue(chunk);
          if (chunk.type === "finish" && short) controller.enqueue({ type: "error", errorText: fail(short) });
        },
      });

      // A part that cannot be written as JSON would break the answer off where it is made into events, unreported.
      const sendable = new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, controller) {
          try {
            JSON.stringify(chunk);
            controller.enqueue(chunk);
          } catch {
            controller.enqueue({ type: "error", errorText: fail({ kind: "failed", code: "unsendable" }) });
            controller.terminate();
          }
        },
      });

      const stream = createUIMessageStream({
        onError,
        execute({ writer }) {
          options.start?.((name, data) => writer.write({ type: `data-${name}`, data, transient: true }));

          // No time limit of our own on a silent provider: a thinking model can be silent in text for minutes while its
          // connection stays alive, and a limit would cut good answers off. Node's limit on a dead connection stays.
          const result = streamText({
            model: setup.model,
            instructions: {
              role: "system",
              content: instructions,
              ...(setup.instructionOptions && { providerOptions: setup.instructionOptions }),
            },
            messages: history,
            tools: offered,
            stopWhen: isStepCount(maxRounds),
            abortSignal: signal,
            // Each retry may wait as long as the provider asks, up to a minute, with nothing to show meanwhile.
            maxRetries: 1,
            ...(setup.providerOptions && { providerOptions: setup.providerOptions }),
            // Left to itself the SDK logs a failed request whole. The stream below reports it.
            onError: () => {},
          });

          const answer = toUIMessageStream({
            stream: result.stream,
            tools: offered,
            generateMessageId: generateId,
            // What a tool's failure says is what the language model was told, so that the history stays as it was.
            redactToolErrors: false,
            onError,
            messageMetadata: noteOn,
          });
          writer.merge(answer.pipeThrough(reportShort));
        },
      });
      return createUIMessageStreamResponse({ stream: stream.pipeThrough(sendable) });
    },
  };
}
