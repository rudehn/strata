// A language model that says what a test tells it to, served as an OpenAI-compatible server beside the app.
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { freePort } from "../apps/server/src/testServers.ts";

/** A piece of one answer, in the order the pieces are given. */
export type Piece =
  | { thinking: string }
  | { text: string }
  | { call: string; input: unknown }
  /** Holds the answer until this settles, or until the request is given up. */
  | { wait: Promise<unknown> }
  /**
   * Refuses the request instead of answering it. The app tries once more after an answer of 408, 429 or 500 and up,
   * which takes the next turn.
   */
  | { status: number; body: unknown };

type Outcome = "answered" | "given up";

export interface Received {
  headers: IncomingHttpHeaders;
  body: {
    model: string;
    messages: { role: string; content: unknown }[];
    tools?: unknown[];
  };
  /** How the request ended: with a whole reply, or given up by the app before that. */
  ended: Promise<Outcome>;
}

export interface Language {
  /** The address the app is to be given, as AGENT_BASE_URL. */
  port: number;
  /** Adds what is said to the next requests, a turn for each. A request with no turn left is refused. */
  says(...turns: Piece[][]): void;
  /** What has been received, in order. */
  requests: Received[];
  /** Forgets the turns and the requests, and gives up the requests still being answered. */
  reset(): void;
  stop(): Promise<void>;
}

/** A promise to be settled by hand, to hold an answer back with. */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open = () => {};
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

async function play(turn: Piece[], id: string, response: ServerResponse, gone: Promise<unknown>): Promise<void> {
  const refusal = turn.find((piece) => "status" in piece);
  if (refusal) {
    // So that the app's second try does not wait.
    response.writeHead(refusal.status, { "content-type": "application/json", "retry-after-ms": "0" });
    response.end(JSON.stringify(refusal.body));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.flushHeaders();
  const delta = (change: object) => response.write(event({ id, choices: [{ index: 0, delta: change }] }));
  let calls = 0;
  for (const piece of turn) {
    if ("wait" in piece) await Promise.race([piece.wait, gone]);
    // Nobody is left to hear the rest.
    if (response.destroyed) return;
    if ("thinking" in piece) delta({ reasoning_content: piece.thinking });
    else if ("text" in piece) delta({ content: piece.text });
    else if ("call" in piece) {
      const args = JSON.stringify(piece.input);
      const call = { index: calls, id: `call-${id}-${calls}`, type: "function" };
      delta({ tool_calls: [{ ...call, function: { name: piece.call, arguments: args } }] });
      calls += 1;
    }
  }
  response.write(
    event({
      id,
      choices: [{ index: 0, delta: {}, finish_reason: calls > 0 ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 20, completion_tokens: 4 },
    }),
  );
  response.end("data: [DONE]\n\n");
}

async function bodyOf(request: IncomingMessage): Promise<Received["body"]> {
  let text = "";
  for await (const chunk of request.setEncoding("utf8")) text += chunk as string;
  return JSON.parse(text) as Received["body"];
}

/** @param host where to listen: this machine alone, unless a container has to reach it. */
export async function startLanguage(host = "127.0.0.1"): Promise<Language> {
  const turns: Piece[][] = [];
  const requests: Received[] = [];

  const server = createServer((request, response) => {
    void (async () => {
      const body = await bodyOf(request);
      const gone = once(response, "close");
      const ended = gone.then((): Outcome => (response.writableFinished ? "answered" : "given up"));
      requests.push({ headers: request.headers, body, ended });
      const turn = turns.shift() ?? [{ status: 400, body: { error: { message: "The test scripted no answer." } } }];
      await play(turn, `answer-${requests.length}`, response, gone);
    })().catch((error: unknown) => {
      console.error("The scripted language model failed:", error);
      response.destroy();
    });
  });

  const port = await freePort();
  server.listen(port, host);
  await once(server, "listening");

  const reset = () => {
    turns.length = 0;
    requests.length = 0;
    server.closeAllConnections();
  };
  return {
    port,
    says: (...more) => void turns.push(...more),
    requests,
    reset,
    async stop() {
      reset();
      server.close();
      await once(server, "close");
    },
  };
}

/** Reads a stream of text until it holds what is asked for. `rest` reads it to its end. */
export function following(response: Response) {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  const more = async () => {
    const { done, value } = await reader.read();
    text += value ?? "";
    return !done;
  };
  return {
    async until(wanted: string): Promise<string> {
      while (!text.includes(wanted)) {
        if (!(await more())) throw new Error(`The answer ended without ${wanted}: ${text}`);
      }
      return text;
    },
    async rest(): Promise<string> {
      while (await more());
      return text;
    },
  };
}
