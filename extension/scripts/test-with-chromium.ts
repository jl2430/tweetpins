#!/usr/bin/env npx tsx
/**
 * Test extension using Playwright's bundled Chromium
 * Chrome 137+ removed --load-extension flag, but Chromium still supports it
 */
import { chromium } from "playwright";
import path from "path";

const EXTENSION_PATH = path.resolve(__dirname, "..");

async function main() {
  console.log("=== 使用 Playwright Chromium 测试扩展 ===\n");
  console.log(`扩展路径: ${EXTENSION_PATH}`);

  // Use a persistent context so login can be saved
  const userDataDir = "/tmp/chromium-extension-test";
  console.log(`用户数据目录: ${userDataDir}`);

  console.log("\n启动 Chromium (带扩展)...");
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });

  console.log("Chromium 已启动");

  // Wait for service worker
  console.log("\n等待扩展 Service Worker...");
  let serviceWorker = context.serviceWorkers()[0];
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent("serviceworker", { timeout: 10000 });
  }

  const extensionId = serviceWorker.url().split("/")[2];
  console.log(`✓ 扩展已加载! ID: ${extensionId}`);
  console.log(`  Service Worker: ${serviceWorker.url()}`);

  // Open bookmarks page
  const page = context.pages()[0] || await context.newPage();
  console.log("\n打开 x.com/i/bookmarks...");
  await page.goto("https://x.com/i/bookmarks");

  // Check if login is needed
  await page.waitForTimeout(3000);
  const currentUrl = page.url();

  if (currentUrl.includes("login")) {
    console.log("\n⚠ 需要登录 x.com");
    console.log("请在浏览器中登录，登录信息会保存到 Chromium 配置中");
    console.log("下次运行时无需再登录\n");
  } else {
    console.log("✓ 已登录 x.com");
  }

  // Open extension popup
  console.log("\n打开扩展 popup...");
  const popupPage = await context.newPage();
  await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
  await popupPage.waitForTimeout(1000);

  console.log("\n=== 测试环境已就绪 ===");
  console.log("- Chromium 运行中");
  console.log("- 扩展已加载");
  console.log("- Bookmarks 页面已打开");
  console.log("- Popup 页面已打开");
  console.log("\n浏览器将保持打开 120 秒供你测试...");
  console.log("(登录后数据会保存，下次无需重新登录)\n");

  await new Promise(r => setTimeout(r, 120000));

  await context.close();
  console.log("测试完成");
}

main().catch(console.error);
