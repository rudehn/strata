import { describe, expect, it } from "vitest";
import { fullDate, fullTime, relativeTime } from "./time.ts";

const NOW = new Date("2026-12-21T12:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

describe("relativeTime", () => {
  it.each([
    [-30, "just now"],
    [44, "just now"],
    [50, "1 minute ago"],
    [3 * 60 + 20, "3 minutes ago"],
    [60 * 60, "1 hour ago"],
    [23 * 60 * 60, "23 hours ago"],
    [24 * 60 * 60, "yesterday"],
    [6 * 24 * 60 * 60, "6 days ago"],
    [8 * 24 * 60 * 60, "last week"],
    [65 * 24 * 60 * 60, "2 months ago"],
    [800 * 24 * 60 * 60, "2 years ago"],
  ])("says %i seconds ago as %s", (seconds, words) => {
    expect(relativeTime(ago(seconds), NOW)).toBe(words);
  });
});

it("writes a date out in full, with and without the time", () => {
  const noon = new Date(2027, 0, 20, 12, 5).toISOString();
  expect(fullDate(noon)).toBe("January 20, 2027");
  expect(fullTime(noon)).toBe("January 20, 2027 at 12:05 PM");
});
