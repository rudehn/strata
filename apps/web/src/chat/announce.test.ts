import type { Part } from "@strata/agent/client";
import { describe, expect, it } from "vitest";
import { unitsOf } from "./announce.ts";

const text = (said: string): Part => ({ type: "text", text: said });

describe("what is read out of an answer", () => {
  it("is a sentence at a time, and no sentence before its end", () => {
    expect(unitsOf([text("One. Two! Thr")], false)).toEqual(["One.", "Two!"]);
    expect(unitsOf([text("Version 2.")], false)).toEqual([]);
    expect(unitsOf([text("Version 2.5 is out. ")], false)).toEqual(["Version 2.5 is out."]);
    expect(unitsOf([text("One. Two")], true)).toEqual(["One.", "Two"]);
  });

  it("says each step once it is over, and no thinking", () => {
    const parts: Part[] = [
      { type: "thinking", text: "Secret.", done: true },
      { type: "step", id: "a", tool: "search", input: {}, state: "done", result: { title: "Searched", text: "" } },
      { type: "step", id: "b", tool: "read", input: {}, state: "running" },
    ];

    expect(unitsOf(parts, false)).toEqual(["Searched"]);
  });

  it("leaves the marks of Markdown and the addresses of links unsaid", () => {
    expect(unitsOf([text("The **[Lathe](node:1a2b3c4d)** is `on`.")], true)).toEqual(["The Lathe is on."]);
  });
});
