import { describe, expect, it, vi } from "vitest";
import { AnswerFailed, userMessage } from "./client.ts";
import { scriptedAgent } from "./scripted.ts";
import { ask, gate, read, search } from "./testSupport.ts";
import type { Failure } from "./client.ts";
import type { Tool } from "./index.ts";

const promptOf = (agent: ReturnType<typeof scriptedAgent>, call: number) => JSON.stringify(agent.calls[call]?.prompt);

describe("converse and readAnswer", () => {
  it("grows the text in pieces", async () => {
    const agent = scriptedAgent([[{ text: ["The disk ", "is in ", "the rack."] }]]);
    const response = await ask(agent);
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const { states, last, error } = await read(response);

    expect(error).toBeUndefined();
    expect(states.map((state) => (state.parts[0]?.type === "text" ? state.parts[0].text : null))).toEqual(
      expect.arrayContaining(["The disk ", "The disk is in ", "The disk is in the rack."]),
    );
    expect(last).toMatchObject({ role: "assistant", parts: [{ type: "text", text: "The disk is in the rack." }] });
    expect(last?.id).toBeTruthy();
    expect(last?.atLimit).toBeUndefined();
  });

  it("ends an answer with a failure when a part of it cannot be sent", async () => {
    const agent = scriptedAgent([[{ text: "Never sent." }]]);
    const failures: Failure[] = [];

    const { error } = await read(await ask(agent, { failures, start: (extra) => extra("unsendable", 1n) }));

    expect(error).toBeInstanceOf(AnswerFailed);
    expect((error as AnswerFailed).failure).toEqual({ kind: "failed", code: "unsendable" });
    expect(failures).toEqual([{ kind: "failed", code: "unsendable" }]);
  });

  it("shows thinking as it arrives, and marks when it is over", async () => {
    const agent = scriptedAgent([[{ thinking: ["First ", "then."] }, { text: "Done." }]]);

    const { states, last } = await read(await ask(agent));

    expect(states).toContainEqual(
      expect.objectContaining({ parts: [{ type: "thinking", text: "First ", done: false }] }),
    );
    expect(last?.parts).toEqual([
      { type: "thinking", text: "First then.", done: true },
      { type: "text", text: "Done." },
    ]);
  });

  it("shows that it is thinking while a summary has not arrived", async () => {
    const pause = gate();
    const agent = scriptedAgent([[{ thinking: ["", { wait: pause.wait }, "All at once."] }, { text: "Done." }]]);
    const response = await ask(agent);

    const states: unknown[] = [];
    const reading = read(response, {
      until: (message) => {
        states.push(message.parts);
        if (message.parts[0]?.type === "thinking" && message.parts[0].text === "") pause.open();
        return false;
      },
    });
    const { last } = await reading;

    expect(states).toContainEqual([{ type: "thinking", text: "", done: false }]);
    expect(last?.parts[0]).toEqual({ type: "thinking", text: "All at once.", done: true });
  });

  it("shows no thinking when there is none, also an empty block of it", async () => {
    const agent = scriptedAgent([[{ thinking: [""] }, { text: "Done." }]]);

    expect((await read(await ask(agent))).last?.parts).toEqual([{ type: "text", text: "Done." }]);
  });

  it("gives the language model a result's text alone, and people all of it", async () => {
    const agent = scriptedAgent([[{ call: "search", input: { text: "disk" } }], [{ text: "Found." }]]);

    const { last, states } = await read(await ask(agent));

    expect(states.some((state) => state.parts[0]?.type === "step" && state.parts[0].state === "running")).toBe(true);
    expect(last?.parts[0]).toEqual({
      type: "step",
      id: "call-1-1",
      tool: "search",
      input: { text: "disk" },
      state: "done",
      result: {
        title: 'Searched for "disk": 1 found',
        text: 'node 1a2b3c4d "disk"',
        links: [{ kind: "node", id: "1a2b3c4d", name: "disk" }],
      },
    });
    expect(promptOf(agent, 1)).toContain('"output":{"type":"text","value":"node 1a2b3c4d \\"disk\\""}');
    expect(promptOf(agent, 1)).not.toContain("Searched for");
  });

  it.each([
    ["a ToolError in its own words", { text: "nothing" }, 'Nothing is called "nothing". Try another name.'],
    ["any other error as failed, without its message", { text: "broken" }, "failed"],
  ])("tells %s", async (_, input, told) => {
    const agent = scriptedAgent([[{ call: "search", input }], [{ text: "Sorry." }]]);
    const failures: Failure[] = [];

    const { last, error } = await read(await ask(agent, { failures }));

    expect(error).toBeUndefined();
    expect(failures).toEqual([]);
    expect(last?.parts[0]).toMatchObject({ type: "step", state: "failed", error: told });
    expect(promptOf(agent, 1)).toContain(JSON.stringify(told));
    expect(promptOf(agent, 1)).not.toContain("hunter2");
  });

  it("tells an invalid input as such", async () => {
    const agent = scriptedAgent([[{ call: "search", input: { text: 3 } }], [{ text: "Sorry." }]]);

    const { last } = await read(await ask(agent));

    expect(last?.parts[0]).toMatchObject({ type: "step", state: "failed", input: { text: 3 } });
    expect(last?.parts[0]).toHaveProperty("error", expect.stringContaining("Invalid input for tool search"));
    expect(promptOf(agent, 1)).toContain("Invalid input for tool search");
  });

  it("stops after 25 rounds of tools and says so", async () => {
    const agent = scriptedAgent(() => [{ call: "search", input: { text: "disk" } }]);

    const { last } = await read(await ask(agent));

    expect(agent.calls).toHaveLength(25);
    expect(last?.atLimit).toBe(true);
    expect(last?.parts).toHaveLength(25);
  });

  it("takes another limit of rounds", async () => {
    const agent = scriptedAgent(() => [{ call: "search", input: { text: "disk" } }], { maxRounds: 2 });

    expect((await read(await ask(agent))).last?.atLimit).toBe(true);
    expect(agent.calls).toHaveLength(2);
  });

  it("adds up the tokens over rounds, also in an answer that is stopped", async () => {
    const stuck = gate();
    const rounds = [
      [{ call: "search", input: { text: "disk" } }, { usage: { in: 100, out: 7 } }],
      [{ text: "Found" }, { usage: { in: 130, out: 5 } }],
    ];

    expect((await read(await ask(scriptedAgent(rounds)))).last?.tokens).toEqual({ in: 230, out: 12 });

    const stopped = scriptedAgent([rounds[0]!, [{ text: ["Fou", { wait: stuck.wait }] }]]);
    const { last } = await read(await ask(stopped), {
      until: (message) => message.parts.some((p) => p.type === "text"),
    });
    expect(last?.tokens).toEqual({ in: 100, out: 7 });
  });

  it("ends the language model's request when the signal stops it, and reports no failure", async () => {
    const stuck = gate();
    const stop = new AbortController();
    const failures: Failure[] = [];
    const agent = scriptedAgent([[{ text: ["Thin", { wait: stuck.wait }] }]]);
    const response = await ask(agent, { signal: stop.signal, failures });

    const { last, error } = await read(response, {
      until: (message) => {
        if (message.parts.length > 0) stop.abort();
        return false;
      },
    });

    expect(agent.calls[0]?.abortSignal?.aborted).toBe(true);
    expect(last?.parts).toEqual([{ type: "text", text: "Thin" }]);
    expect(error).toBeInstanceOf(AnswerFailed);
    expect(failures).toEqual([]);
  });

  it("gives a tool the signal", async () => {
    let seen: AbortSignal | undefined;
    const stop = new AbortController();
    const look: Tool = {
      ...(search as Tool),
      run: (input, signal) => {
        seen = signal;
        return search.run(input as { text: string }, signal);
      },
    };
    const agent = scriptedAgent([[{ call: "search", input: { text: "disk" } }], [{ text: "Found." }]]);

    await read(await ask(agent, { signal: stop.signal, tools: [look] }));
    stop.abort();

    expect(seen?.aborted).toBe(true);
  });

  it("sends the app's own data beside the answer, and does not keep it", async () => {
    let send: (name: string, data: unknown) => void = () => {};
    const look: Tool = {
      ...(search as Tool),
      run: (input, signal) => {
        send("changed", { revision: 2 });
        return search.run(input as { text: string }, signal);
      },
    };
    const agent = scriptedAgent([[{ call: "search", input: { text: "disk" } }], [{ text: "Found." }]]);
    const extras: unknown[] = [];

    const response = await ask(agent, {
      tools: [look],
      start: (extra) => {
        send = extra;
        extra("hello", { revision: 1 });
      },
    });
    const { last } = await read(response, { extra: (name, data) => extras.push([name, data]) });

    expect(extras).toEqual([
      ["hello", { revision: 1 }],
      ["changed", { revision: 2 }],
    ]);
    expect(JSON.stringify(last?.raw)).not.toContain("revision");
  });

  it("puts what the app noted with a message after it", async () => {
    const agent = scriptedAgent([[{ text: "Here." }]]);

    await read(await ask(agent, { messages: [userMessage("u1", "What is this?", { selected: "disk" }).raw] }));

    expect(agent.calls[0]?.prompt).toEqual([
      expect.objectContaining({ role: "system" }),
      expect.objectContaining({
        role: "user",
        content: [
          expect.objectContaining({ type: "text", text: "What is this?" }),
          expect.objectContaining({ type: "text", text: 'Note: {"selected":"disk"}' }),
        ],
      }),
    ]);
  });

  it.each([
    ["a refusal", { finish: "content-filter" as const }, { kind: "refused" }],
    ["a cut at the length limit", { finish: "length" as const }, { kind: "failed", code: "length" }],
    [
      "a context window that is full",
      { finish: "length" as const, raw: "model_context_window_exceeded" },
      { kind: "too-long" },
    ],
    ["an end as an error", { finish: "error" as const }, { kind: "failed" }],
  ])("fails %s after giving what came", async (_, finish, failure) => {
    const agent = scriptedAgent([[{ text: "I cannot" }, finish]]);
    const failures: Failure[] = [];

    const { last, error } = await read(await ask(agent, { failures }));

    expect(last?.parts).toEqual([{ type: "text", text: "I cannot" }]);
    expect((error as AnswerFailed).failure).toEqual(failure);
    expect(failures).toEqual([failure]);
  });

  // Servers have their own words for having finished, such as "eos": the answer did finish.
  it("takes an end for a reason it does not know as a whole answer", async () => {
    const agent = scriptedAgent([[{ text: "Done." }, { finish: "other" }]]);

    expect((await read(await ask(agent))).error).toBeUndefined();
  });

  it("reports a failure once, and logs nothing that was said", async () => {
    const written = vi.fn();
    const spies = (["log", "warn", "error", "info", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(written),
    );
    const failures: Failure[] = [];
    const agent = scriptedAgent([[{ text: "secret answer" }, { error: new Error("secret provider message") }]]);

    const { error } = await read(await ask(agent, { failures }));
    spies.forEach((spy) => spy.mockRestore());

    expect((error as AnswerFailed).failure).toEqual({ kind: "failed" });
    expect(failures).toEqual([{ kind: "failed" }]);
    expect(written).not.toHaveBeenCalled();
  });
});
