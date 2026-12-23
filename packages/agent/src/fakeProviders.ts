// The two providers' servers, played through `fetch`: what is sent to them, and what is made of their answers.
import { vi } from "vitest";

export interface Sent {
  url: string;
  headers: Headers;
  body: Record<string, unknown> & { messages: { role: string; content: unknown }[] };
  signal: AbortSignal | undefined;
}

type Reply = (signal: AbortSignal | undefined) => Response;

/** Answers each request with the next reply, the last one again and again, and keeps what was sent. */
export function fakeFetch(...replies: Reply[]): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", (url: string | URL, init: RequestInit) => {
    const reply = replies[Math.min(sent.length, replies.length - 1)]!;
    sent.push({
      url: String(url),
      headers: new Headers(init.headers),
      body: JSON.parse(init.body as string) as Sent["body"],
      signal: init.signal ?? undefined,
    });
    return Promise.resolve().then(() => reply(init.signal ?? undefined));
  });
  return sent;
}

/**
 * How a stream ends other than by its provider's end signal: it stays open until the request is aborted, it closes, or
 * the connection is lost.
 */
type Ending = "hang" | "early" | "drop";

function events(frames: string[], ending?: Ending): Reply {
  return (signal) => {
    const encoder = new TextEncoder();
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
      // One frame at a time, so that all of them have been read before the connection is lost.
      pull(controller) {
        const frame = frames[next++];
        if (frame !== undefined) controller.enqueue(encoder.encode(frame));
        else if (ending === "drop") controller.error(new TypeError("terminated"));
        else if (ending !== "hang") controller.close();
        else return new Promise<void>(() => signal?.addEventListener("abort", () => controller.error(signal.reason)));
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
}

export const status =
  (code: number, body: unknown): Reply =>
  () =>
    new Response(JSON.stringify(body), {
      status: code,
      // So that the retries of what is worth retrying do not wait.
      headers: { "content-type": "application/json", "retry-after-ms": "0" },
    });

type Block = { thinking: string; signature?: string } | { text: string } | { tool: string; id: string; json: string };

const claudeEvent = (data: { type: string } & Record<string, unknown>) =>
  `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * An answer as Anthropic streams it. With an `ending`, the answer's end is left out, and so is the end of a last block
 * of text or thinking; a block of thinking is closed only with its signature.
 */
export function claude(
  blocks: Block[],
  options: { ending?: Ending; error?: { type: string; message: string } } = {},
): Reply {
  const frames = [
    claudeEvent({
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-6",
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    }),
  ];
  blocks.forEach((block, index) => {
    const delta = (change: object) => frames.push(claudeEvent({ type: "content_block_delta", index, delta: change }));
    const open = (content_block: object) =>
      frames.push(claudeEvent({ type: "content_block_start", index, content_block }));
    const last = index === blocks.length - 1 && options.ending !== undefined && !("tool" in block);
    if ("thinking" in block) {
      open({ type: "thinking", thinking: "", signature: "" });
      delta({ type: "thinking_delta", thinking: block.thinking });
      if (block.signature !== undefined) delta({ type: "signature_delta", signature: block.signature });
    } else if ("text" in block) {
      open({ type: "text", text: "" });
      delta({ type: "text_delta", text: block.text });
    } else {
      open({ type: "tool_use", id: block.id, name: block.tool, input: {} });
      delta({ type: "input_json_delta", partial_json: block.json });
    }
    if (!last) frames.push(claudeEvent({ type: "content_block_stop", index }));
  });
  if (options.error) frames.push(claudeEvent({ type: "error", error: options.error }));
  else if (!options.ending) {
    const stop = blocks.some((block) => "tool" in block) ? "tool_use" : "end_turn";
    frames.push(
      claudeEvent({ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 5 } }),
      claudeEvent({ type: "message_stop" }),
    );
  }
  return events(frames, options.ending);
}

const openaiEvent = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

/** A tool call as a part of an OpenAI-compatible server's answer. */
export const openaiCall = (index: number, id: string, name: string, args: string) => ({
  tool_calls: [{ index, id, type: "function", function: { name, arguments: args } }],
});

/** An answer as an OpenAI-compatible server streams it. */
export function openai(deltas: object[], options: { finish?: string; error?: object; ending?: Ending } = {}): Reply {
  const frames = deltas.map((delta) => openaiEvent({ id: "c1", choices: [{ index: 0, delta }] }));
  if (options.error) frames.push(openaiEvent({ error: options.error }));
  else if (!options.ending) {
    frames.push(
      openaiEvent({
        id: "c1",
        choices: [{ index: 0, delta: {}, finish_reason: options.finish ?? "stop" }],
        usage: { prompt_tokens: 20, completion_tokens: 4 },
      }),
      "data: [DONE]\n\n",
    );
  }
  return events(frames, options.ending);
}
