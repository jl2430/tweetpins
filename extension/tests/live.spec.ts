/**
 * Live Tests - Run against real x.com with a logged-in Chrome session
 *
 * Prerequisites:
 * 1. Start Chrome with: google-chrome --remote-debugging-port=9222 --user-data-dir="/tmp/chrome-debug"
 * 2. Log in to x.com and ensure you have bookmarks
 * 3. Load the extension manually in chrome://extensions
 * 4. Run: npm run test:live
 *
 * These tests are marked as manual and should NOT run in CI.
 */

import { test, expect, chromium, type Browser, type BrowserContext } from "@playwright/test";

test.describe("Live Extension Tests", () => {
  let browser: Browser;
  let context: BrowserContext;

  test.beforeAll(async () => {
    // Connect to existing Chrome instance
    browser = await chromium.connectOverCDP("http://localhost:9222");
    const contexts = browser.contexts();
    context = contexts[0] || (await browser.newContext());
  });

  test.afterAll(async () => {
    // Don't close the browser - we're connected to user's session
  });

  test.skip("can access bookmarks page", async () => {
    const page = await context.newPage();

    await page.goto("https://x.com/i/bookmarks");
    await page.waitForLoadState("networkidle");

    // Should see bookmarks page content
    const title = await page.title();
    expect(title).toContain("Bookmarks");

    // Check for bookmark items (data-testid may vary)
    const content = await page.content();
    expect(content).toContain("Bookmarks");

    await page.close();
  });

  test.skip("extension captures bookmarks GraphQL", async () => {
    const page = await context.newPage();

    // Listen for console messages from extension
    const logs: string[] = [];
    page.on("console", (msg) => {
      const text = msg.text();
      if (text.includes("tweetpins") || text.includes("Bookmarks")) {
        logs.push(text);
      }
    });

    await page.goto("https://x.com/i/bookmarks");
    await page.waitForLoadState("networkidle");

    // Wait for extension to capture data
    await page.waitForTimeout(5000);

    // Check that extension logged something
    console.log("Extension logs:", logs);

    await page.close();
  });

  test.skip("extraction workflow", async () => {
    // This test runs a minimal extraction
    // WARNING: This will actually extract your bookmarks

    const page = await context.newPage();
    await page.goto("https://x.com/i/bookmarks");
    await page.waitForLoadState("networkidle");

    // Find extension popup - this requires knowing extension ID
    // For now, skip actual automation

    console.log("Manual test: open popup and click Start");

    await page.waitForTimeout(10000);
    await page.close();
  });
});

test.describe("Live API Integration", () => {
  test.skip("extension-api receives data", async () => {
    // Verify that the extension-api at localhost:3002 receives extracted data

    const response = await fetch("http://localhost:3002/api/stats");
    expect(response.ok).toBe(true);

    const stats = await response.json();
    console.log("API stats:", stats);

    expect(stats).toHaveProperty("tweets");
    expect(stats).toHaveProperty("bookmarks");
  });
});
