import type { ModelDocument } from "@strata/core";
import { describe, expect, it } from "vitest";
import { createServerCopy } from "./serverCopy.ts";

const model = (revision: number): ModelDocument => ({
  id: "m",
  name: `At ${revision}`,
  description: "",
  revision,
  nodes: [],
  edges: [],
});
const quiet = { gone: false, anySent: false, laterSent: false };

describe("the copy of the server's model", () => {
  it("ignores an answer overtaken on its way, and takes one from a server that has gone back", () => {
    const copy = createServerCopy(model(5));

    expect(copy.offer(model(3), 4, quiet)).toBe("ignored");
    expect(copy.offer(model(3), 5, { ...quiet, anySent: true })).toBe("ignored");
    expect(copy.offer(model(3), 5, quiet)).toBe("taken");
    expect(copy.revision).toBe(3);
  });

  it("waits, out of date, while more than one batch may have reached the server", () => {
    const copy = createServerCopy(model(1));

    expect(copy.offer(model(3), 1, { gone: false, anySent: true, laterSent: true })).toBe("kept");
    expect(copy.stale).toBe(true);
    expect(copy.revision).toBe(1);
  });

  it("knows it is out of date when a batch is confirmed past the next revision", () => {
    const copy = createServerCopy(model(1));

    expect(copy.confirm([], 2, 0)).toBe(true);
    expect(copy.stale).toBe(false);
    expect(copy.confirm([], 4, 0)).toBe(true);
    expect(copy.stale).toBe(true);
  });

  it("leaves alone a batch that a model read since it was sent has brought in", () => {
    const copy = createServerCopy(model(1));
    copy.offer(model(2), 1, quiet);

    expect(copy.confirm([], 2, 0)).toBe(false);
  });
});
