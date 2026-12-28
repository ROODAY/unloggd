import { defineConfig, devices } from "@playwright/test";

// Uses the Chrome already on this computer, so there is no browser to download.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/build.ts",
  fullyParallel: true,
  workers: 4,
  use: { timezoneId: "America/New_York", locale: "en-US" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome" }, testIgnore: /phone/ },
    { name: "phone", use: { ...devices["Pixel 7"], channel: "chrome" }, testMatch: /phone/ },
  ],
});
