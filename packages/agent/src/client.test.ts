import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AnswerFailed, readAnswer, restore, userMessage } from "./client.ts";
import { scriptedAgent } from "./scripted.ts";
import { ask, read } from "./testSupport.ts";

const failureOf = async (response: Response) => {
  try {
    for await (const message of readAnswer(response, () => {})) void message;
  } catch (error) {
    return (error as AnswerFailed).failure;
  }
  return null;
};

const stream = (text: string) => new Response(text, { headers: { "content-type": "text/event-stream" } });

describe("the browser's half", () => {
  it("pulls in no provider code", () => {
    const source = readFileSync(new URL("./client.ts", import.meta.url), "utf8");
    const imported = new Set([...source.matchAll(/\bfrom\s+"([^"]+)"/g)].map((match) => match[1]));
    expect([...imported]).toEqual(["ai/ui"]);
  });

  it("makes a person's message, showing its text and not the note", () => {
    const message = userMessage("u1", "Hello", { layer: "rack" });

    expect(message).toMatchObject({ id: "u1", role: "user", parts: [{ type: "text", text: "Hello" }] });
    expect(JSON.stringify(message.raw)).toContain("rack");
    expect(userMessage("u2", "Hello").raw).toEqual({
      id: "u2",
      role: "user",
      parts: [{ type: "text", text: "Hello" }],
    });
  });

  it("restores what was kept", async () => {
    const agent = scriptedAgent([
      [{ thinking: ["Hm."] }, { call: "search", input: { text: "disk" } }],
      [{ text: "Found." }],
    ]);
    const { last } = await read(await ask(agent));

    expect(restore(JSON.parse(JSON.stringify(last?.raw)))).toEqual(last);
    const mine = userMessage("u1", "Hello", { layer: "rack" });
    expect(restore(JSON.parse(JSON.stringify(mine.raw)))).toEqual(mine);
  });

  it.each([null, "text", {}, { id: "a", role: "system", parts: [] }, { id: "a", role: "user" }])(
    "refuses to restore %j",
    (raw) => {
      expect(() => restore(raw)).toThrow(TypeError);
    },
  );

  it("fails an answer that breaks off", async () => {
    expect(await failureOf(stream('data: {"type":"start","messageId":"a"}\n\n'))).toEqual({
      kind: "failed",
      code: "cut-off",
    });
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new TypeError("network"));
      },
    });
    expect(await failureOf(new Response(broken))).toEqual({ kind: "failed", code: "cut-off" });
  });

  it("fails an answer that is not one", async () => {
    expect(await failureOf(new Response("too large", { status: 413 }))).toEqual({ kind: "too-long", code: 413 });
    expect(await failureOf(new Response("oh", { status: 500 }))).toEqual({ kind: "failed", code: 500 });
    expect(await failureOf(stream("data: nonsense\n\n"))).toEqual({ kind: "failed", code: "cut-off" });
  });
});
