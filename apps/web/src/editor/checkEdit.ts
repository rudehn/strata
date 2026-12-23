// Whether an edit can be made, before anything is done about it.
import { applyBatch, batchSchema, LIMITS, planReversal } from "@strata/core";
import type { Effect, ErrorCode, Graph, Operation, OperationError } from "@strata/core";
import { fits } from "./batchSize.ts";

/** Why an edit was not made: core's refusal, or one of the editor's own. */
export type EditError = Omit<OperationError, "code"> & { code: ErrorCode | "closed" | "invalid" };

const TOO_MUCH = "That is too much to change at once. Nothing was changed.";
const TOO_MUCH_TO_DELETE = "That is too much to delete at once, because it could not be undone. Delete it in parts.";
export const tooMuchTo = (verb: string) => `That is too much to ${verb.toLowerCase()} at once. Nothing was changed.`;

/** Why an edit cannot be made, for a person: core's own words name operations and ids. */
const PLAINLY: Record<ErrorCode, string> = {
  "duplicate-id": "This has been changed elsewhere.",
  "not-found": "Something this was about has been deleted.",
  "parent-loop": "A thing cannot be inside itself.",
  "too-many-properties": `A thing can hold ${LIMITS.properties} properties.`,
};

export type Checked =
  | { error: EditError }
  | { error?: undefined; operations: Operation[]; graph: Graph; effects: Effect[] };

/** What the operations would do to the graph as it is on screen, or why they are not to be made. */
export function checkEdit(screen: Graph, operations: Operation[]): Checked {
  const removes = operations.some(({ op }) => op === "removeNode" || op === "removeEdge");
  const tooLarge = { error: { index: 0, code: "invalid", message: removes ? TOO_MUCH_TO_DELETE : TOO_MUCH } } as const;
  if (!fits(operations)) return tooLarge;
  // The server would refuse an invalid value, and the change would be shown as made only to be lost.
  const parsed = batchSchema.safeParse(operations);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return { error: { index: Number(issue?.path[0] ?? 0), code: "invalid", message: issue?.message ?? "Invalid change." } };
  }
  const result = applyBatch(screen, parsed.data);
  if (!result.ok) return { error: { ...result.error, message: PLAINLY[result.error.code] } };
  // One operation can remove far more than can be put back in one batch.
  if (removes && result.effects.length > 0 && !fits(planReversal(result.graph, result.effects).operations)) return tooLarge;
  return { operations: parsed.data, graph: result.graph, effects: result.effects };
}
