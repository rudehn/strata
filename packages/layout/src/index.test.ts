import { describe, expect, it, vi } from "vitest";

// Each notes that it was loaded, and stands for the file of ELK it names.
const loaded = vi.hoisted(() => [] as string[]);
vi.mock("elkjs", () => (loaded.push("elkjs"), {}));
vi.mock("elkjs/lib/main.js", () => (loaded.push("main"), {}));
vi.mock("elkjs/lib/elk-api.js", () => (loaded.push("elk-api"), {}));
vi.mock("elkjs/lib/elk.bundled.js", () => (loaded.push("elk.bundled"), { default: {} }));

describe("the main entry", () => {
  it("does not load ELK, which the engine's does", async () => {
    await import("./index.ts");
    expect(loaded).toEqual([]);

    // So that the test is not one that could not fail.
    await import("./engine.ts");
    expect(loaded).toEqual(["elk.bundled"]);
  });
});
