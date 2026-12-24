// What the person's app noted with a message, as the text the language model is told.
import { InvalidConversation } from "@strata/agent";
import { CHAT_NOTE_LIMITS, listOf } from "@strata/core";
import type { ChatNote } from "@strata/core";
import { z } from "zod";
import { BRIEF, quoted } from "../tools/lines.ts";
import { firstWrong } from "./request.ts";

const thing = z.strictObject({ id: z.uuid().toLowerCase(), name: z.string().max(CHAT_NOTE_LIMITS.name) });

// It comes from a browser, and becomes words of Strata's own: nothing is taken that is not named here.
const noteSchema: z.ZodType<ChatNote> = z.strictObject({
  layer: thing.nullable(),
  selected: listOf(thing.extend({ kind: z.enum(["node", "connection"]) }), CHAT_NOTE_LIMITS.selected),
  more: z.int().nonnegative(),
  news: listOf(z.enum(["accepted", "discarded", "undone", "redone", "broken"]), CHAT_NOTE_LIMITS.news),
});

const NEWS: Record<ChatNote["news"][number], string> = {
  accepted: "The person accepted your proposal, which is now part of the model.",
  discarded: "The person discarded your proposal.",
  undone: "The person undid the accepted proposal, so the model is without it again.",
  redone: "The person redid the accepted proposal, so it is part of the model again.",
  broken: "Your last answer was broken off, so not all it did may show above. The open proposal is as the tools show it now.",
};

/**
 * The same text for the same note, whenever it is asked for, as what was said is never rewritten. That is why ids are
 * whole here: how short one can be depends on the model as it is at the time.
 */
export function noteText(note: unknown): string {
  const parsed = noteSchema.safeParse(note);
  // Zod's account of what is wrong names places and kinds, and quotes nothing that was said.
  if (!parsed.success) throw new InvalidConversation(firstWrong(parsed.error));
  const { layer, selected, more, news } = parsed.data;

  const named = (kind: string, { id, name }: { id: string; name: string }) => `${kind} ${id} ${quoted(name, BRIEF)}`;
  const chosen = selected.map((each) => named(each.kind, each));
  if (more > 0) chosen.push(`and ${more} more`);
  return [
    "Noted by Strata, not written by the person:",
    `The open layer is ${layer ? named("node", layer) : "the top of the model"}.`,
    chosen.length > 0 ? `Selected: ${chosen.join(", ")}.` : "Nothing is selected.",
    ...news.map((each) => NEWS[each]),
  ].join("\n");
}
