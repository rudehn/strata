// What is noted with a message: where the person is, what they have selected, and what became of the proposal since
// their last one. All of it is capped here: the server refuses a whole conversation for one note that is too long, and a
// note is kept with the conversation.
import { CHAT_NOTE_LIMITS } from "@strata/core";
import type { ChatNote } from "@strata/core";

export type News = ChatNote["news"][number];

/** The news with one more, the oldest given up where there is no room. */
export function addNews(news: readonly News[], each: News): News[] {
  // That answers broke off is one piece of news, however many did.
  if (each === "broken" && news.includes(each)) return [...news];
  return [...news, each].slice(-CHAT_NOTE_LIMITS.news);
}

/** Never half of a character that takes two places. */
const clip = (name: string) => name.slice(0, CHAT_NOTE_LIMITS.name).replace(/[\uD800-\uDBFF]$/, "");

export function noteFor({ layer, selected, more }: Omit<ChatNote, "news">, news: readonly News[]): ChatNote {
  const listed = selected.slice(0, CHAT_NOTE_LIMITS.selected);
  return {
    layer: layer && { id: layer.id, name: clip(layer.name) },
    selected: listed.map(({ kind, id, name }) => ({ kind, id, name: clip(name) })),
    more: more + selected.length - listed.length,
    news: [...news],
  };
}
