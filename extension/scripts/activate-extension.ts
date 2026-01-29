#!/usr/bin/env npx tsx
import { chromium } from "playwright";

async function main() {
  const browser = await chromium.connectOverCDP("http://localhost:9222");
  const context = browser.contexts()[0];

  // Find bookmarks page or create one
  let page = context.pages().find(p => p.url().includes("x.com"));
  if (!page) {
    page = await context.newPage();
  }

  console.log("刷新书签页面以激活扩展...");
  await page.goto("https://x.com/i/bookmarks", { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);

  // Check service workers again
  const workers = context.serviceWorkers();
  console.log(`\nService Workers (${workers.length}):`);
  workers.forEach(w => console.log(`  ${w.url()}`));

  // Also check background pages
  const bgPages = context.backgroundPages();
  console.log(`\nBackground Pages (${bgPages.length}):`);
  bgPages.forEach(p => console.log(`  ${p.url()}`));

  // Get extension ID from chrome://extensions
  const extPage = await context.newPage();
  await extPage.goto("chrome://extensions");
  await extPage.waitForTimeout(1000);

  // Try to find extension ID
  const extId = await extPage.evaluate(() => {
    const card = document.querySelector('extensions-item');
    return card?.id || null;
  });
  console.log(`\n扩展 ID: ${extId || "未找到"}`);

  // Try opening the popup directly
  if (extId) {
    console.log("\n尝试打开扩展 popup...");
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extId}/popup.html`);
    await popupPage.waitForTimeout(2000);

    // Check service workers again after popup
    const workers2 = context.serviceWorkers();
    console.log(`\nService Workers 激活后 (${workers2.length}):`);
    workers2.forEach(w => console.log(`  ${w.url()}`));
  }
}

main().catch(console.error);
