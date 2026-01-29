import { type BrowserContext, type Page, expect } from "@playwright/test";
import path from "path";
import fs from "fs";

const FIXTURES_DIR = path.resolve(__dirname, "../fixtures");

/**
 * Wait for extension service worker to be ready
 */
export async function waitForExtension(
  context: BrowserContext,
  timeout = 10000
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    // Check both service workers and background pages (MV2 vs MV3)
    const workers = context.serviceWorkers();
    const bgPages = context.backgroundPages();

    // Debug: log all workers and background pages
    if (workers.length > 0 || bgPages.length > 0) {
      console.log(`[waitForExtension] Found ${workers.length} service workers, ${bgPages.length} background pages`);
      workers.forEach((w, i) => console.log(`  SW ${i}: ${w.url()}`));
      bgPages.forEach((p, i) => console.log(`  BG ${i}: ${p.url()}`));
    }

    // Look for our extension in service workers
    const extWorker = workers.find((w) => {
      const url = w.url();
      return url.includes("chrome-extension://");
    });

    // Also check background pages
    const extBgPage = bgPages.find((p) => p.url().includes("chrome-extension://"));

    if (extWorker || extBgPage) {
      console.log(`[waitForExtension] Found extension!`);
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }

  // Final debug output
  const workers = context.serviceWorkers();
  const bgPages = context.backgroundPages();
  console.log(`[waitForExtension] Timeout! Service workers: ${workers.map(w => w.url()).join(", ") || "none"}`);
  console.log(`[waitForExtension] Timeout! Background pages: ${bgPages.map(p => p.url()).join(", ") || "none"}`);
  throw new Error("Extension service worker not found");
}

/**
 * Load a JSON fixture file
 */
export function loadFixture<T = unknown>(name: string): T {
  const filePath = path.join(FIXTURES_DIR, name);
  const content = fs.readFileSync(filePath, "utf-8");
  return JSON.parse(content) as T;
}

/**
 * Set up GraphQL route interception for mocked responses
 */
export async function mockGraphQL(
  page: Page,
  responses: Record<string, unknown>
): Promise<void> {
  await page.route("**/i/api/graphql/**", async (route) => {
    const url = route.request().url();

    // Extract operation name from URL
    for (const [opName, response] of Object.entries(responses)) {
      if (url.includes(opName)) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(response),
        });
        return;
      }
    }

    // Let other requests through
    await route.continue();
  });
}

/**
 * Navigate to bookmarks page and wait for it to load
 */
export async function goToBookmarks(page: Page): Promise<void> {
  await page.goto("https://x.com/i/bookmarks");
  // Wait for the page to be somewhat loaded
  await page.waitForLoadState("domcontentloaded");
}

/**
 * Open extension popup and return its page
 */
export async function openPopup(
  context: BrowserContext
): Promise<Page> {
  // Get extension ID from service worker URL
  const workers = context.serviceWorkers();
  const extWorker = workers.find((w) => w.url().includes("tweetpins"));
  if (!extWorker) {
    throw new Error("Extension not found");
  }

  const extUrl = extWorker.url();
  const extId = extUrl.match(/chrome-extension:\/\/([^/]+)/)?.[1];
  if (!extId) {
    throw new Error("Could not extract extension ID");
  }

  // Open popup
  const popupUrl = `chrome-extension://${extId}/popup.html`;
  const popup = await context.newPage();
  await popup.goto(popupUrl);
  return popup;
}

/**
 * Get extension's IndexedDB data
 */
export async function getExtensionData(
  context: BrowserContext
): Promise<{ tweets: unknown[]; bookmarks: unknown[] }> {
  const workers = context.serviceWorkers();
  const extWorker = workers.find((w) => w.url().includes("tweetpins"));
  if (!extWorker) {
    throw new Error("Extension not found");
  }

  // We can't directly access IndexedDB from service worker via Playwright
  // Instead, we'd need to use the popup or a content script
  // For now, return empty - tests should use API verification instead
  return { tweets: [], bookmarks: [] };
}

/**
 * Start the extension API server for tests
 */
export async function startTestApi(): Promise<{ port: number; stop: () => void }> {
  // The extension-api should be started externally for now
  // In a real setup, we'd spawn it here
  return {
    port: 3002,
    stop: () => {},
  };
}

/**
 * Create a mock Twitter page that simulates bookmarks
 */
export async function createMockTwitterPage(
  context: BrowserContext,
  bookmarksResponse: unknown
): Promise<Page> {
  const page = await context.newPage();

  // Intercept the bookmarks GraphQL request
  await page.route("**/i/api/graphql/**/Bookmarks**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(bookmarksResponse),
    });
  });

  // Also need to intercept the initial page load
  // Twitter is a SPA so we need minimal HTML
  await page.route("https://x.com/i/bookmarks**", async (route) => {
    if (route.request().resourceType() === "document") {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `
<!DOCTYPE html>
<html>
<head><title>Bookmarks / X</title></head>
<body>
  <div id="react-root">
    <div data-testid="primaryColumn">
      <h2>Bookmarks</h2>
      <div data-testid="cellInnerDiv">Mock bookmarks page</div>
    </div>
  </div>
  <script>
    // Simulate minimal Twitter environment
    window.__INITIAL_STATE__ = {};
  </script>
</body>
</html>`,
      });
    } else {
      await route.continue();
    }
  });

  return page;
}
