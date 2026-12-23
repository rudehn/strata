import { describe, expect, it } from "vitest";
import { createHistory } from "./history.ts";
import type { Part, Waiting } from "./history.ts";

const renamed = (before: string, after: string): Part => ({
  effects: [{ entity: "node", id: "n", field: "name", before, after }],
});

describe("the history", () => {
  it("joins the edits of one visit into one step, unless someone else wrote in between", () => {
    const history = createHistory(() => []);
    const visit = {};

    const first = history.record("Rename", renamed("a", "ab"), visit).entry;
    expect(history.record("Rename", renamed("ab", "abc"), visit).entry).toBe(first);
    expect(history.record("Rename", renamed("x", "xy"), visit).entry).not.toBe(first);
  });

  it("has nothing to take back for a field left as it was found", () => {
    const history = createHistory(() => []);
    const visit = {};

    history.record("Rename", renamed("a", "ab"), visit);
    history.record("Rename", renamed("ab", "a"), visit);

    expect(history.next("undo")).toBeUndefined();
    expect(history.take("undo")).toBeUndefined();
  });

  it("brings back what a lost edit had cleared", () => {
    const history = createHistory(() => []);
    const redoable = history.add("redo", "Add", renamed("a", "b"));
    const part = renamed("b", "c");
    const { entry, cleared } = history.record("Rename", part);
    expect(history.next("redo")).toBeUndefined();

    history.unrecord(entry, part, cleared);

    expect(history.next("undo")).toBeUndefined();
    expect(history.next("redo")).toBe(redoable);
  });

  it("hands what a lost edit had cleared to a later one that still waits", () => {
    const later: Waiting = { cleared: [] };
    const history = createHistory(() => [later]);
    const redoable = history.add("redo", "Add", renamed("a", "b"));
    const part = renamed("b", "c");
    const { entry, cleared } = history.record("Rename", part);

    history.unrecord(entry, part, cleared);

    expect(history.next("redo")).toBeUndefined();
    expect(later.cleared).toEqual([redoable]);
  });
});
