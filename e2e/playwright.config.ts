import { defineConfig, devices } from "@playwright/test";
import { TEST_HOST } from "./harness.ts";

// The app is built first: `npm run e2e` at the root does both.
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  // Timing has its own run: perf.config.ts.
  testIgnore: "perf/**",
  // One server and one database for the whole run. See harness.ts.
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Not a speed limit, which perf.config.ts is for: a save can take several seconds on a busy machine.
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    launchOptions: { args: [`--host-resolver-rules=MAP ${TEST_HOST} 127.0.0.1`] },
  },
});
