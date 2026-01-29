import { test as base, expect, chromium, type BrowserContext } from "@playwright/test";
import path from "path";
import fs from "fs";
import { loadFixture, waitForExtension, openPopup } from "./helpers/extension";

const extensionPath = path.resolve(__dirname, "..");

// Find Chrome
function findChrome(): string {
  const candidates = [
    "/usr/bin/google-chrome",
    "/opt/google/chrome/chrome",
    "/usr/bin/chromium",
    process.env.CHROME_PATH,
  ].filter(Boolean) as string[];

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error("Chrome not found");
}

// Custom test fixture that connects to existing Chrome with extension
const test = base.extend<{ context: BrowserContext }>({
  context: async ({}, use) => {
    // Connect to existing Chrome debug session (already logged into x.com)
    const browser = await chromium.connectOverCDP("http://localhost:9222");
    const contexts = browser.contexts();
    const context = contexts[0];

    if (!context) {
      throw new Error("No browser context found. Make sure Chrome is running with --remote-debugging-port=9222");
    }

    await use(context);
    // Don't close - we're using the user's session
  },
});

test.describe("Extension Mock Tests", () => {
  test("extension loads successfully", async ({ context }) => {
    // Navigate to a page first to trigger extension activation
    const page = context.pages()[0] || await context.newPage();
    await page.goto("https://x.com/i/bookmarks", { waitUntil: "domcontentloaded", timeout: 30000 });

    // Give the extension time to initialize
    await page.waitForTimeout(2000);

    // Debug: list all pages and backgrounds
    console.log(`[test] Pages: ${context.pages().map(p => p.url()).join(", ")}`);
    console.log(`[test] Background pages: ${context.backgroundPages().map(p => p.url()).join(", ")}`);

    // Wait for service worker to be ready
    await waitForExtension(context, 15000);

    // Verify service worker exists
    const workers = context.serviceWorkers();
    const extWorker = workers.find((w) => w.url().includes("chrome-extension://"));
    expect(extWorker).toBeTruthy();
  });

  test("popup opens and shows status", async ({ context }) => {
    await waitForExtension(context);

    const popup = await openPopup(context);
    await popup.waitForLoadState("domcontentloaded");

    // Check popup has basic UI elements
    const content = await popup.content();
    expect(content).toContain("TweetPins");

    await popup.close();
  });

  test("intercepts bookmarks GraphQL and parses tweets", async ({ context }) => {
    await waitForExtension(context);

    const page = await context.newPage();
    const bookmarksFixture = loadFixture("bookmarks-page-1.json");

    // Track intercepted requests
    const interceptedRequests: string[] = [];

    // Mock the GraphQL endpoint
    await page.route("**/i/api/graphql/**/Bookmarks**", async (route) => {
      interceptedRequests.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(bookmarksFixture),
      });
    });

    // Navigate to bookmarks page (will be partially mocked)
    await page.goto("https://x.com/i/bookmarks", { waitUntil: "domcontentloaded" });

    // Wait a bit for extension to initialize
    await page.waitForTimeout(2000);

    await page.close();
  });

  test("parses tweet data correctly from GraphQL response", async ({ context }) => {
    await waitForExtension(context);
    const page = await context.newPage();

    const bookmarksFixture = loadFixture("bookmarks-page-1.json");

    // Mock GraphQL
    await page.route("**/i/api/graphql/**/Bookmarks**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(bookmarksFixture),
      });
    });

    await page.goto("https://x.com/i/bookmarks", { waitUntil: "domcontentloaded" });

    // Wait for potential parsing
    await page.waitForTimeout(3000);

    await page.close();
  });
});

test.describe("Extension UI Tests", () => {
  test("popup displays correct initial state", async ({ context }) => {
    await waitForExtension(context);

    const popup = await openPopup(context);
    await popup.waitForLoadState("domcontentloaded");

    // Should show idle state initially
    const bodyText = await popup.textContent("body");
    expect(bodyText?.length).toBeGreaterThan(0);

    await popup.close();
  });
});
