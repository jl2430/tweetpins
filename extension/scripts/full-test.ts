#!/usr/bin/env npx tsx
/**
 * 完整的扩展功能测试
 */
import { chromium } from "playwright";

const EXTENSION_ID = "ohnahimiajdfdbcnhnikpabkmnbgpbai";

async function main() {
  console.log("=== TweetPins 扩展功能测试 ===\n");

  // Connect to browser
  console.log("1. 连接浏览器...");
  const browser = await chromium.connectOverCDP("http://localhost:9222");
  const context = browser.contexts()[0];
  console.log("   ✓ 已连接\n");

  // Find or create bookmarks page
  console.log("2. 检查书签页面...");
  let bookmarksPage = context.pages().find(p => p.url().includes("x.com/i/bookmarks"));
  if (!bookmarksPage) {
    bookmarksPage = await context.newPage();
    await bookmarksPage.goto("https://x.com/i/bookmarks");
    await bookmarksPage.waitForTimeout(3000);
  }
  console.log(`   ✓ 书签页面: ${bookmarksPage.url()}\n`);

  // Check extension service worker
  console.log("3. 检查扩展 Service Worker...");
  const workers = context.serviceWorkers();
  const extWorker = workers.find(w => w.url().includes(EXTENSION_ID));
  if (extWorker) {
    console.log(`   ✓ Service Worker 运行中: ${extWorker.url()}\n`);
  } else {
    console.log("   ⚠ Service Worker 未找到\n");
  }

  // Open popup and check status
  console.log("4. 打开扩展 Popup...");
  const popupPage = await context.newPage();
  await popupPage.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
  await popupPage.waitForTimeout(1000);

  // Get popup content
  const popupContent = await popupPage.textContent("body");
  console.log(`   Popup 内容:\n   ${popupContent?.replace(/\n/g, "\n   ")}\n`);

  // Listen for console messages from bookmarks page
  console.log("5. 监听页面消息...");
  bookmarksPage.on("console", msg => {
    const text = msg.text();
    if (text.includes("tweetpins") || text.includes("extension") || text.includes("Bookmarks")) {
      console.log(`   [console] ${text}`);
    }
  });

  // Scroll the bookmarks page to trigger loading
  console.log("\n6. 滚动页面测试加载...");
  await bookmarksPage.bringToFront();
  await bookmarksPage.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
  });
  await bookmarksPage.waitForTimeout(2000);

  await bookmarksPage.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await bookmarksPage.waitForTimeout(2000);

  console.log("   ✓ 滚动完成\n");

  // Take screenshot of current state
  console.log("7. 截图当前状态...");
  await bookmarksPage.screenshot({ path: "/tmp/bookmarks-test.png" });
  await popupPage.screenshot({ path: "/tmp/popup-test.png" });
  console.log("   ✓ 截图保存到 /tmp/bookmarks-test.png 和 /tmp/popup-test.png\n");

  console.log("=== 测试完成 ===");
  console.log("浏览器保持运行，你可以：");
  console.log("- 在 Popup 中点击 Start 开始提取");
  console.log("- 查看控制台输出");
  console.log("- 检查 extension-api 是否收到数据");
}

main().catch(err => {
  console.error("测试错误:", err.message);
});
