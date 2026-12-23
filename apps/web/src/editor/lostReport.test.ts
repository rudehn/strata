import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client.ts";
import { createLostReport } from "./lostReport.ts";
import type { SaveState } from "./saver.ts";

const change = (summary: string) => ({ summary, operations: [] });

describe("telling of lost changes", () => {
  it("waits for what was queued with them, then says it all at once", () => {
    const behind = change("Second");
    const queue = { state: "saving" as SaveState, queued: [behind], batches: () => queue.queued };
    const told: string[] = [];
    const report = createLostReport(queue, (message) => told.push(message));

    report.add(new ApiError(413, "too-large", "Too large."), [change("First")]);
    report.tell();
    expect(told).toEqual([]);

    queue.queued = [];
    report.add(new ApiError(413, "too-large", "Too large."), [behind]);
    report.tell();

    expect(told).toEqual(["A change was too large to save. These changes were not saved: “First”, “Second”."]);
  });
});
