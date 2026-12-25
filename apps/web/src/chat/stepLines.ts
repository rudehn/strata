// What a step says while it runs. Once it is over, the tool's own title says what came of it.
import type { Part } from "@strata/agent/client";

export type Step = Extract<Part, { type: "step" }>;

/** @param nameOf the name of the node with this id, which may be a short one, if there is one. */
export function runningLine({ tool, input }: Step, nameOf: (id: string) => string | undefined = () => undefined): string {
  // As far as it has arrived, so any of it may be missing.
  const given = (input ?? {}) as { text?: unknown; node?: unknown; ids?: unknown };
  switch (tool) {
    case "describe_model":
      return "Looking over the model";
    case "open_layer": {
      if (given.node === null) return "Opening the top";
      const name = typeof given.node === "string" ? nameOf(given.node) : undefined;
      return name ? `Opening ${name}` : "Opening a layer";
    }
    case "search":
      return typeof given.text === "string" && given.text !== "" ? `Searching for "${given.text}"` : "Searching";
    case "read": {
      const count = Array.isArray(given.ids) ? given.ids.length : 0;
      return count > 1 ? `Reading ${count} things` : "Reading";
    }
    case "propose_changes":
      return "Proposing changes";
    case "clear_proposal":
      return "Clearing the proposal";
    default:
      return `Using ${tool}`;
  }
}
