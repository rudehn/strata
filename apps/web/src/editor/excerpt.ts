// A piece of a long text, around what was searched for.
import { matchRanges } from "@strata/core";

export interface Part {
  text: string;
  hit: boolean;
}

// How far along a match can start and still be in view in a narrow row, and how much then comes before it.
const IN_VIEW = 24;
const LEAD = 16;
// More than the widest row shows.
const LONGEST = 160;

/** The text on one line, from a little before its first match, in parts that did and did not match. */
export function excerpt(text: string, query: string): Part[] {
  const line = text.replace(/\s+/g, " ");
  const ranges = matchRanges(line, query);
  const first = ranges[0]?.[0] ?? 0;
  let from = first > IN_VIEW ? first - LEAD : 0;
  // At the start of a word, if that costs little of what comes before.
  const space = from > 0 ? line.indexOf(" ", from) : -1;
  if (space >= 0 && space < Math.min(first, from + LEAD / 2)) from = space + 1;
  // Not between the two halves of a character.
  if (/[\udc00-\udfff]/.test(line.charAt(from))) from -= 1;
  const to = from + LONGEST;
  const parts: Part[] = from > 0 ? [{ text: "…", hit: false }] : [];
  let at = from;
  for (const [start, end] of ranges) {
    if (start >= to) break;
    if (start > at) parts.push({ text: line.slice(at, start), hit: false });
    parts.push({ text: line.slice(start, end), hit: true });
    at = end;
  }
  if (at < to && at < line.length) parts.push({ text: line.slice(at, to), hit: false });
  return parts;
}
