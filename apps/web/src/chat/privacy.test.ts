// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

/** As the page of one visit has it. */
async function visit() {
  vi.resetModules();
  return (await import("./privacy.ts")).toldBefore;
}

beforeEach(() => localStorage.clear());

it("says whom it goes to throughout the first visit, and not from the next on", async () => {
  const first = await visit();
  expect(first("one.example")).toBe(false);
  expect(first("one.example")).toBe(false);

  expect((await visit())("one.example")).toBe(true);
});

it("says it again when it goes to someone else", async () => {
  (await visit())("one.example");

  expect((await visit())("two.example")).toBe(false);
  expect((await visit())("two.example")).toBe(true);
});
