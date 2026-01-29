#!/usr/bin/env npx tsx
/**
 * 自动开始提取书签
 */
import { chromium } from "playwright";

const EXTENSION_ID = "ohnahimiajdfdbcnhnikpabkmnbgpbai";
const MAX_TWEETS = 100;

async function main() {
  console.log("=== 开始提取书签 ===\n");

  const browser = await chromium.connectOverCDP("http://localhost:9222");
  const context = browser.contexts()[0];

  // Open popup
  console.log("打开扩展 Popup...");
  const popupPage = await context.newPage();
  await popupPage.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
  await popupPage.waitForTimeout(1000);

  // Set max tweets limit (if there's an input field)
  // Looking at the popup, there's no maxTweets field visible, but we can try to set it via the options
  // The extension might use default settings

  // Click Start button
  console.log("点击 Start 按钮...");
  await popupPage.click('button:has-text("Start")');
  await popupPage.waitForTimeout(2000);

  // Monitor extraction progress
  console.log("\n监控提取进度...\n");

  let lastTweets = 0;
  let stagnantCount = 0;

  for (let i = 0; i < 120; i++) { // Max 2 minutes
    // Check API stats
    try {
      const res = await fetch("http://localhost:3002/api/stats");
      const stats = await res.json();

      const tweets = stats.totalTweets || 0;
      const bookmarks = stats.totalBookmarks || 0;
      const state = stats.extractionState?.state || "unknown";

      console.log(`[${i * 2}s] State: ${state}, Tweets: ${tweets}, Bookmarks: ${bookmarks}`);

      // Check if we've reached our limit
      if (tweets >= MAX_TWEETS) {
        console.log(`\n✓ 已达到 ${MAX_TWEETS} 条目标，停止提取...`);
        await popupPage.click('button:has-text("Stop")');
        break;
      }

      // Check for completion or stagnation
      if (state === "done") {
        console.log("\n✓ 提取完成！");
        break;
      }

      if (tweets === lastTweets) {
        stagnantCount++;
        if (stagnantCount > 15) { // 30 seconds without progress
          console.log("\n⚠ 提取似乎停滞，检查状态...");
        }
      } else {
        stagnantCount = 0;
      }

      lastTweets = tweets;

    } catch (err) {
      console.log(`[${i * 2}s] API 请求失败`);
    }

    await new Promise(r => setTimeout(r, 2000));
  }

  // Final stats
  console.log("\n=== 最终统计 ===");
  try {
    const res = await fetch("http://localhost:3002/api/stats");
    const stats = await res.json();
    console.log(`Tweets: ${stats.totalTweets}`);
    console.log(`Bookmarks: ${stats.totalBookmarks}`);
    console.log(`State: ${stats.extractionState?.state}`);
  } catch (err) {
    console.log("无法获取最终统计");
  }

  console.log("\n前端地址: http://localhost:5173");
  console.log("请在浏览器中查看结果！");
}

main().catch(err => {
  console.error("错误:", err.message);
});
