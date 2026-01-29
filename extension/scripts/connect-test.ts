#!/usr/bin/env npx tsx
import { chromium } from "playwright";

async function main() {
  console.log("Connecting to Chrome on port 9334...");

  const browser = await chromium.connectOverCDP("http://localhost:9334");
  const contexts = browser.contexts();
  console.log(`Found ${contexts.length} contexts`);

  const context = contexts[0];
  if (!context) {
    console.log("No context found!");
    return;
  }

  // Check service workers
  const workers = context.serviceWorkers();
  console.log(`Service workers: ${workers.length}`);
  workers.forEach(w => console.log(`  ${w.url()}`));

  // Navigate to x.com/i/bookmarks
  const page = context.pages()[0] || await context.newPage();
  console.log("Navigating to x.com/i/bookmarks...");
  await page.goto("https://x.com/i/bookmarks");
  await page.waitForTimeout(3000);

  // Check again
  const workers2 = context.serviceWorkers();
  console.log(`\nService workers after navigation: ${workers2.length}`);
  workers2.forEach(w => console.log(`  ${w.url()}`));

  // Check console logs
  page.on("console", msg => {
    if (msg.text().includes("tweetpins") || msg.text().includes("extension")) {
      console.log(`[console] ${msg.text()}`);
    }
  });

  console.log("\nWaiting 10 seconds for extension activity...");
  await page.waitForTimeout(10000);

  console.log("Done");
}

main().catch(console.error);
