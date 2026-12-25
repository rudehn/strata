import { describe, expect, it } from "vitest";
import { ariaShortcuts, SHORTCUTS, written } from "./keys.ts";

describe("the shortcuts", () => {
  it("are written as the keyboard at hand has them", () => {
    expect(written("Shift+Mod+Z", true)).toBe("Shift+⌘Z");
    expect(written("Shift+Mod+Z", false)).toBe("Ctrl+Shift+Z");
    expect(written("Backspace", true)).toBe("⌫");
    expect(written("Delete", false)).toBe("Del");
  });

  it("are named for a screen reader as the browser names keys, all the ways of each", () => {
    expect(ariaShortcuts("search", true)).toBe("Meta+K /");
    expect(ariaShortcuts("search", false)).toBe("Control+K /");
  });

  it("each have an id of their own and no keys of another's", () => {
    const ids = SHORTCUTS.map(({ id }) => id);
    const keys = SHORTCUTS.flatMap((each) => [...each.keys]);

    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
