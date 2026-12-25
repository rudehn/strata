// What a screen reader is told of an answer: each sentence of it once it is whole, and each step once it is over. The
// thinking is not read out.
import type { Part } from "@strata/agent/client";
import { runningLine } from "./stepLines.ts";

/** Text as it is said: without the marks of Markdown, and with a link as its words alone. */
const spoken = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`|^#{1,6} /gm, "");

const SENTENCE = /[\s\S]*?(?:[.!?]+["')\]]*(?=\s)|[。！？]+|\n)/g;

/** @param done whether nothing more is coming, which makes the last sentence whole. */
export function unitsOf(parts: readonly Part[], done: boolean): string[] {
  const units: string[] = [];
  for (const [at, part] of parts.entries()) {
    if (part.type === "thinking") continue;
    if (part.type === "step") {
      // Those after it are said after it.
      if (part.state === "running") break;
      units.push(part.state === "done" ? part.result!.title : `${runningLine(part)} failed`);
      continue;
    }
    const text = spoken(part.text);
    const sentences: string[] = text.match(SENTENCE) ?? [];
    const rest = text.slice(sentences.join("").length);
    // Only the last part can still grow.
    if (done || at < parts.length - 1) sentences.push(rest);
    units.push(...sentences.map((sentence) => sentence.trim()).filter(Boolean));
  }
  return units;
}
