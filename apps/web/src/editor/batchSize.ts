// Whether the server takes a batch for its size, so that one it would refuse is never queued: a refusal by the server
// takes every other unsaved change with it.
import { LIMITS } from "@strata/core";
import type { Operation } from "@strata/core";

// Room in a request for what goes with the operations: ids, the revision and a summary of 200 characters, escaped.
const ENVELOPE = 4096;

/** No fewer than the bytes this takes as JSON, and quick to work out, as measuring them exactly is not. */
function atMost(value: unknown): number {
  // Escaped, a character can take six bytes.
  if (typeof value === "string") return value.length * 6 + 2;
  // The longest a number is written.
  if (typeof value !== "object" || value === null) return 24;
  let total = 2;
  if (Array.isArray(value)) for (const item of value) total += atMost(item) + 1;
  else for (const key in value) total += key.length * 6 + 4 + atMost((value as Record<string, unknown>)[key]);
  return total;
}

/** Measured exactly only where the quick answer is near the limit. */
export function fits(operations: Operation[]): boolean {
  if (operations.length > LIMITS.batch) return false;
  const room = LIMITS.requestBytes - ENVELOPE;
  return atMost(operations) <= room || new TextEncoder().encode(JSON.stringify(operations)).length <= room;
}
