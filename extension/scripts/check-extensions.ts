#!/usr/bin/env npx tsx
import { chromium } from "playwright";

async function main() {
  const browser = await chromium.connectOverCDP("http://localhost:9222");
  const context = browser.contexts()[0];
  const page = await context.newPage();

  await page.goto("chrome://extensions");
  await page.waitForTimeout(2000);
  await page.screenshot({ path: "/tmp/extensions-check.png" });
  console.log("截图已保存到 /tmp/extensions-check.png");
}

main().catch(console.error);
