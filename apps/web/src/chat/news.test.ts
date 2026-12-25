import { describe, expect, it } from "vitest";
import { addNews } from "./news.ts";

describe("news", () => {
  it("is kept in order, and no more than a note can carry", () => {
    let news = addNews([], "accepted");
    for (let each = 0; each < 100; each++) news = addNews(news, "undone");

    expect(news).toHaveLength(100);
    expect(news.every((each) => each === "undone")).toBe(true);
  });

  it("says once that answers broke off", () => {
    expect(addNews(addNews(["accepted"], "broken"), "broken")).toEqual(["accepted", "broken"]);
  });
});
