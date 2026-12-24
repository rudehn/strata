import { describe, expect, it } from "vitest";
import { z } from "zod";
import { strataTools } from "./index.ts";
import { INSTRUCTIONS } from "./instructions.ts";
import { workbench } from "./testing.ts";

const definitions = (tools: ReturnType<typeof strataTools>) =>
  JSON.stringify(tools.map(({ name, description, input }) => ({ name, description, input: z.toJSONSchema(input) })));

describe("strataTools", () => {
  it("are the six of the design", () => {
    expect(workbench().tools.map((tool) => tool.name)).toEqual([
      "describe_model",
      "open_layer",
      "search",
      "read",
      "propose_changes",
      "clear_proposal",
    ]);
  });

  it("have the same definitions for every model, and can be written as JSON schemas", () => {
    expect(definitions(workbench().tools)).toBe(definitions(workbench().tools));
  });

  it("says of clear_proposal that it is also how to keep what was proposed for removal", () => {
    const clear = workbench().tools.find((tool) => tool.name === "clear_proposal")!;

    expect(clear.description).toContain("to keep something that is proposed for removal");
  });

  it("tell the language model that a short id is the start of the whole one that a note gives", () => {
    expect(INSTRUCTIONS).toContain("the start of its whole id");
    expect(INSTRUCTIONS).toContain("The tools take both");
  });

  it("say connection, never edge, and use no em dash", () => {
    const said = `${INSTRUCTIONS}\n${definitions(workbench().tools)}`;

    expect(said).not.toMatch(/\bedges?\b/i);
    expect(said).not.toContain("\u2014");
    expect(INSTRUCTIONS).toContain("[name](node:ID)");
    expect(INSTRUCTIONS).toContain("[name](connection:ID)");
  });
});
