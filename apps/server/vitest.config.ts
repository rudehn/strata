import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Not speed limits. A test works against a real Postgres, and a hook may start or stop its container, which takes
    // well over the default 10 seconds on a busy machine.
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
