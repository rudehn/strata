// A language model that says what it is told to, for tests of what is built on an agent.
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import { agentFor } from "./converse.ts";
import type { Agent } from "./converse.ts";

/** Holds the answer until the promise settles, or until the request is aborted. */
interface Wait {
  wait: Promise<unknown>;
}

/** Text and thinking come in the pieces given, with any wait among them. */
export type ScriptedPiece =
  | { thinking: (string | Wait)[] }
  | { text: string | (string | Wait)[] }
  | { call: string; input: unknown }
  | { usage: { in: number; out: number } }
  | { finish: "content-filter" | "length" | "error" | "other"; raw?: string }
  | { error: unknown };

/** What the language model says to one request. */
export type ScriptedRound = ScriptedPiece[];

export interface ScriptedAgent extends Agent {
  /** What the language model was asked, request by request. */
  calls: LanguageModelV4CallOptions[];
}

function held(wait: Promise<unknown>, signal: AbortSignal | undefined): Promise<unknown> {
  const aborted = new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason as Error)));
  return Promise.race([wait, aborted]);
}

async function* parts(
  round: ScriptedRound,
  call: number,
  signal?: AbortSignal,
): AsyncGenerator<LanguageModelV4StreamPart> {
  let usage = { in: 10, out: 5 };
  let finish: { finish: "content-filter" | "length" | "error" | "other" | "stop" | "tool-calls"; raw?: string } = {
    finish: "stop",
  };
  let failed = false;
  yield { type: "stream-start", warnings: [] };

  for (const [index, piece] of round.entries()) {
    const id = `${call}-${index + 1}`;
    if ("thinking" in piece || "text" in piece) {
      const type = "thinking" in piece ? "reasoning" : "text";
      yield { type: `${type}-start`, id };
      for (const delta of "thinking" in piece ? piece.thinking : [piece.text].flat()) {
        if (typeof delta === "string") yield { type: `${type}-delta`, id, delta };
        else await held(delta.wait, signal);
      }
      yield { type: `${type}-end`, id };
    } else if ("call" in piece) {
      finish = { finish: "tool-calls" };
      yield { type: "tool-call", toolCallId: `call-${id}`, toolName: piece.call, input: JSON.stringify(piece.input) };
    } else if ("usage" in piece) usage = piece.usage;
    else if ("finish" in piece) finish = piece;
    else {
      failed = true;
      yield { type: "error", error: piece.error };
    }
  }

  if (failed) return;
  yield {
    type: "finish",
    finishReason: { unified: finish.finish, raw: finish.raw },
    usage: {
      inputTokens: { total: usage.in, noCache: usage.in, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: usage.out, text: usage.out, reasoning: 0 },
    },
  };
}

/** An agent whose language model plays `rounds`, one for each request. */
export function scriptedAgent(
  rounds: ScriptedRound[] | ((call: number) => ScriptedRound),
  options?: { maxRounds?: number },
): ScriptedAgent {
  const calls: LanguageModelV4CallOptions[] = [];
  const model = new MockLanguageModelV4({
    doStream(asked) {
      calls.push(asked);
      const call = calls.length;
      const round = typeof rounds === "function" ? rounds(call) : (rounds[call - 1] ?? []);
      const source = parts(round, call, asked.abortSignal);
      return Promise.resolve({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          async pull(controller) {
            const next = await source.next();
            if (next.done) controller.close();
            else controller.enqueue(next.value);
          },
        }),
      });
    },
  });
  return { ...agentFor({ model, about: { model: "scripted", sentTo: "nowhere", keyed: false } }, options), calls };
}
