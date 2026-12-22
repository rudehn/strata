import { defineConfig, devices } from "@playwright/test";

// The app is built first: `npm run e2e` at the root does both.
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  // One server and one database for the whole run. See harness.ts.
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], trace: "retain-on-failure" },
});
