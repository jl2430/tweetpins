#!/usr/bin/env npx tsx
/**
 * Load extension via Chrome UI automation
 */
import { chromium } from "playwright";

const EXTENSION_PATH = "/home/bruce/tweetpins/extension";

async function main() {
  console.log("连接到 Chrome...");
  const browser = await chromium.connectOverCDP("http://localhost:9222");
  const context = browser.contexts()[0];

  if (!context) {
    console.log("错误：没有找到浏览器上下文");
    return;
  }

  const page = await context.newPage();

  console.log("打开 chrome://extensions...");
  await page.goto("chrome://extensions");
  await page.waitForTimeout(1000);

  // Enable Developer mode
  console.log("开启 Developer mode...");
  const devModeToggle = page.locator("#devMode");
  const isEnabled = await devModeToggle.isChecked().catch(() => false);

  if (!isEnabled) {
    await devModeToggle.click();
    await page.waitForTimeout(500);
    console.log("Developer mode 已开启");
  }

  // Screenshot to see current state
  await page.screenshot({ path: "/tmp/ext-before-load.png" });
  console.log("截图保存到 /tmp/ext-before-load.png");

  console.log("\n请手动完成以下步骤：");
  console.log("1. 点击「Load unpacked」按钮");
  console.log(`2. 选择目录: ${EXTENSION_PATH}`);
  console.log("3. 点击「选择」确认\n");

  console.log("等待 30 秒让你完成操作...");
  await page.waitForTimeout(30000);

  // Check if extension loaded
  const workers = context.serviceWorkers();
  console.log(`\n检测到 ${workers.length} 个 service workers:`);
  workers.forEach(w => console.log(`  ${w.url()}`));

  await page.screenshot({ path: "/tmp/ext-after-load.png" });
  console.log("截图保存到 /tmp/ext-after-load.png");
}

main().catch(console.error);
