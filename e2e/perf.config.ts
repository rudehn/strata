import { defineConfig, devices } from "@playwright/test";

// Kept out of the ordinary browser tests: these measure time, which needs a quiet machine. See docs/performance.md.
export default defineConfig({
  testDir: "perf",
  testMatch: "*.spec.ts",
  workers: 1,
  timeout: 600_000,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    // A laptop's screen.
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    // The full browser, which draws with the graphics processor where the small headless one cannot.
    channel: "chromium",
    launchOptions: { args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=default"] },
  },
});
