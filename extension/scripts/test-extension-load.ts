#!/usr/bin/env npx tsx
/**
 * Test script to load extension via UI automation
 */

import { chromium } from "playwright";
import path from "path";

const extensionPath = path.resolve(__dirname, "..");

async function main() {
  console.log(`Extension path: ${extensionPath}`);

  const userDataDir = `/tmp/ext-test-${Date.now()}`;
  console.log(`User data dir: ${userDataDir}`);

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    executablePath: "/usr/bin/google-chrome",
    args: [
      "--no-first-run",
      "--disable-default-apps",
    ],
  });

  console.log("Chrome launched");

  const page = await context.newPage();
  await page.goto("chrome://extensions");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1000);

  // Enable Developer mode
  console.log("Enabling Developer mode...");
  const devModeToggle = page.locator("#devMode");
  const isEnabled = await devModeToggle.isChecked();

  if (!isEnabled) {
    await devModeToggle.click();
    await page.waitForTimeout(500);
    console.log("Developer mode enabled");
  } else {
    console.log("Developer mode already enabled");
  }

  // Click "Load unpacked"
  console.log("Clicking Load unpacked...");
  await page.locator("#loadUnpacked").click();

  // Wait for file dialog - we need to handle this differently
  // Playwright can set input files using fileChooser
  console.log("Waiting for file chooser...");

  const [fileChooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    // The click already happened above
  ]);

  console.log(`Setting directory: ${extensionPath}`);
  await fileChooser.setFiles(extensionPath);

  await page.waitForTimeout(2000);
  await page.screenshot({ path: "/tmp/extensions-after-load.png" });
  console.log("Screenshot saved to /tmp/extensions-after-load.png");

  // Check for service workers now
  console.log("\nChecking for extension...");
  for (let i = 0; i < 10; i++) {
    const workers = context.serviceWorkers();
    if (workers.length > 0) {
      console.log(`Found ${workers.length} service workers:`);
      workers.forEach(w => console.log(`  ${w.url()}`));
      break;
    }
    await new Promise(r => setTimeout(r, 500));
  }

  // Navigate to x.com/i/bookmarks to test
  console.log("\nNavigating to x.com/i/bookmarks...");
  await page.goto("https://x.com/i/bookmarks");
  await page.waitForTimeout(5000);

  console.log("\nKeeping browser open for 60 seconds...");
  await new Promise(r => setTimeout(r, 60000));

  await context.close();
}

main().catch(console.error);
