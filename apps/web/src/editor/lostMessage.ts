// What to tell a person about the changes the server would not take.
import { LIMITS } from "@strata/core";
import type { Effect, ErrorCode, Graph, Operation } from "@strata/core";
import { ApiError } from "../api/client.ts";

// How many lost changes a message names.
const NAMED = 10;

/** The changes the server refused in one go, and what it said. */
export interface Refused {
  error: ApiError;
  batches: { summary: string; operations: Operation[]; part: { effects: Effect[] } }[];
}

const removes = ({ op }: Operation) => op === "removeNode" || op === "removeEdge";

/** Whether it may be a deletion that had been done already, which only the model as it is now can tell. */
export const mayBeDone = ({ error, batches }: Refused) =>
  error.status === 422 && error.code === "not-found" && batches.every(({ operations }) => operations.every(removes));

/**
 * What of the refused changes is lost: all of them, but for deletions of which nothing is left to delete. That takes in
 * what was inside or joined to what they named, some of which may have been moved out of the way elsewhere.
 * @param graph The model as the server has it since the refusals.
 */
export function stillLost(refused: Refused[], graph: Graph): Refused[] {
  return refused.flatMap((refusal) => {
    if (!mayBeDone(refusal)) return [refusal];
    const batches = refusal.batches.filter(({ part }) =>
      part.effects.some(({ entity, id }) => (entity === "node" ? graph.nodes : graph.edges).has(id)),
    );
    return batches.length > 0 ? [{ ...refusal, batches }] : [];
  });
}

export const isDeleted = (error: unknown) =>
  error instanceof ApiError && error.status === 404 && error.code === "not-found";

/** Why the server's core refused a change. */
const REFUSED: Record<ErrorCode, string> = {
  "duplicate-id": "Something a change was to add is there already.",
  "not-found": "Something a change was about has been deleted.",
  "parent-loop": "A change would have put something inside itself.",
  "too-many-properties": `A change would have given something more than ${LIMITS.properties} properties.`,
};

/** Why, for a person. */
function reasonFor(error: ApiError): string {
  if (error.status === 413) return "A change was too large to save.";
  if (error.status === 400) return "The server could not read a change.";
  if (error.status === 422 && Object.hasOwn(REFUSED, error.code)) return REFUSED[error.code as ErrorCode];
  return "The server refused a change.";
}

/** The ids an operation cannot do without, apart from any it adds. */
function needs(operation: Operation): (string | null | undefined)[] {
  switch (operation.op) {
    case "addNode":
      return [operation.node.parentId];
    case "addEdge":
      return [operation.edge.sourceId, operation.edge.targetId];
    case "updateNode":
      return [operation.id, operation.set?.parentId];
    case "updateEdge":
      return [operation.id, operation.set?.sourceId, operation.set?.targetId];
    case "updateModel":
      return [];
    default:
      return [operation.id];
  }
}

/**
 * One message for everything lost: each true reason once, then what was not saved.
 * @param never The ids of what the changes lost so far were to add, to which those of these are added.
 */
export function lostMessage(refused: Refused[], never: Set<string>): string {
  const lost = refused.flatMap(({ batches }) => batches);
  // A field saved many times as it was typed in is one thing to be told of.
  const unique = [...new Set(lost.map(({ summary }) => summary))];
  const names = unique.slice(0, NAMED).map((summary) => `“${summary}”`);
  if (unique.length > NAMED) names.push(`and ${unique.length - NAMED} more`);
  const which = lost.length === 1 ? "This change was not saved" : "These changes were not saved";
  const list = ` ${which}: ${names.join(", ")}.`;
  // In the past: it is kept until dismissed, by when the model may have been restored.
  if (refused.some(({ error }) => isDeleted(error))) return `This model had been deleted.${list}`;

  const reasons = new Set<string>();
  for (const { error, batches } of refused) {
    const operations = batches.flatMap((batch) => batch.operations);
    // One that only lacks what an earlier lost change was to add is lost for that one's reason.
    const follows = error.code === "not-found" && operations.flatMap(needs).some((id) => id && never.has(id));
    if (!follows) reasons.add(reasonFor(error));
    for (const operation of operations) {
      if (operation.op === "addNode") never.add(operation.node.id);
      else if (operation.op === "addEdge") never.add(operation.edge.id);
    }
  }
  // Each of them follows one that an earlier message told of.
  if (reasons.size === 0) {
    reasons.add(lost.length === 1 ? "It needed a change that was not saved." : "They needed changes that were not saved.");
  }
  return `${[...reasons].join(" ")}${list}`;
}
