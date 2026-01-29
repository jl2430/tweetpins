import { defineConfig, devices } from "@playwright/test";
import path from "path";
import fs from "fs";

const extensionPath = path.resolve(__dirname);

// Find Chrome executable
function findChrome(): string | undefined {
  const candidates = [
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    process.env.CHROME_PATH,
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      console.log(`[playwright] Using Chrome: ${candidate}`);
      return candidate;
    }
  }
  console.log("[playwright] No Chrome found!");
  return undefined;
}

const chromePath = findChrome();
console.log(`[playwright] Extension path: ${extensionPath}`);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false, // Extensions don't work well with parallel
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: "list",
  timeout: 60000,

  use: {
    trace: "on-first-retry",
    video: "on-first-retry",
  },

  projects: [
    {
      name: "mock",
      testMatch: /mock\.spec\.ts/,
      use: {
        // Extensions require headed mode with real Chrome/Chromium
        headless: false,
        launchOptions: {
          executablePath: chromePath,
          args: [
            `--disable-extensions-except=${extensionPath}`,
            `--load-extension=${extensionPath}`,
            "--no-first-run",
            "--disable-default-apps",
          ],
        },
      },
    },
    {
      name: "live",
      testMatch: /live\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
      },
    },
  ],
});
