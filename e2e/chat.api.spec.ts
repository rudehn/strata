// The chat through the real server and database, with a scripted language model.
import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import type { ChatNote, ChatRequest, ProposalUpdate, Settings } from "@strata/core";
import { readAnswer, userMessage } from "../packages/agent/src/client.ts";
import type { Message } from "../packages/agent/src/client.ts";
import { expect, test } from "./fixtures.ts";

const nowhere: ChatNote = { layer: null, selected: [], more: 0, news: [] };

const question = (text: string): ChatRequest => ({
  messages: [userMessage(randomUUID(), text, nowhere).raw],
  proposal: null,
});

/** Asks, and reads the answer to its end with what was sent beside it. */
async function ask(request: APIRequestContext, model: string, data: ChatRequest) {
  const response = await request.post(`/api/models/${model}/chat`, { data });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/event-stream");
  const extras: [string, unknown][] = [];
  let message: Message | undefined;
  const sent = new Response(await response.text(), { headers: response.headers() });
  for await (message of readAnswer(sent, (name, extra) => extras.push([name, extra]))) void message;
  return { message: message!, extras };
}

const node = (name: string) => ({
  id: randomUUID(),
  parentId: null,
  type: "",
  name,
  description: "",
  properties: {},
  x: 0,
  y: 0,
  width: 184,
  height: 64,
});

test("answers a question over a tool, and changes nothing", async ({ request, seed, language }) => {
  const { id } = await seed.model("Workshop");
  await seed.change(id, [{ op: "addNode", node: node("Lathe") }]);
  const before = await seed.read(id);
  language.says(
    [{ thinking: "I will look." }, { call: "search", input: { text: "lathe" } }],
    [{ text: "There is one lathe." }],
  );

  const settings = (await (await request.get("/api/settings")).json()) as Settings;
  const { message } = await ask(request, id, question("Is there a lathe?"));

  expect(settings.chat?.model).toBe("scripted");
  expect(message.parts).toMatchObject([
    { type: "thinking", text: "I will look.", done: true },
    { type: "step", tool: "search", state: "done", result: { title: 'Searched for "lathe": 1 found' } },
    { type: "text", text: "There is one lathe." },
  ]);
  expect(JSON.stringify(language.requests[1]!.body.messages)).toContain("Lathe");
  expect(await seed.read(id)).toEqual(before);
});

test("answers with a proposal, which changes nothing until it is accepted", async ({ request, seed, language }) => {
  const { id } = await seed.model("Workshop");
  await seed.change(id, [{ op: "addNode", node: node("Lathe") }]);
  const before = await seed.read(id);
  const changes = [{ do: "add_node", as: "new:drill", inside: null, name: "Drill" }];
  language.says([{ call: "propose_changes", input: { changes } }], [{ text: "I proposed a drill." }]);

  const { message, extras } = await ask(request, id, question("Add a drill."));

  expect(message.parts.at(-1)).toEqual({ type: "text", text: "I proposed a drill." });
  expect(extras).toEqual([["proposal", expect.anything()]]);
  const { proposal, revision } = extras[0]![1] as ProposalUpdate;
  expect(revision).toBe(before.revision);
  expect(proposal?.operations).toMatchObject([{ op: "addNode", node: { name: "Drill" } }]);
  expect(await seed.read(id)).toEqual(before);
});
