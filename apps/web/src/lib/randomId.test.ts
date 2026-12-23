import { expect, it, vi } from "vitest";
import { z } from "zod";
import { randomId } from "./randomId.ts";

it("makes lower-case version 4 ids without what only a secure page has", () => {
  // Over plain HTTP, on any name but localhost, there is getRandomValues and no randomUUID.
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  vi.stubGlobal("crypto", { getRandomValues });

  const ids = Array.from({ length: 1000 }, randomId);

  expect(new Set(ids).size).toBe(1000);
  for (const id of ids) {
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(z.uuid().safeParse(id).success).toBe(true);
  }
});
