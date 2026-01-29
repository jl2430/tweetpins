#!/usr/bin/env npx tsx
/**
 * 连接到已登录的 Chromium 进行测试
 * 前提：先运行 setup-chromium.sh 完成登录
 */
import { chromium, type BrowserContext } from "playwright";
import { execSync, spawn } from "child_process";
import path from "path";
import fs from "fs";

const EXTENSION_PATH = path.resolve(__dirname, "..");
const USER_DATA_DIR = "/tmp/chromium-tweetpins";
const DEBUG_PORT = 9222;

function getChromiumPath(): string {
  // Find Playwright's Chromium
  const cacheDir = path.join(process.env.HOME!, ".cache/ms-playwright");

  if (fs.existsSync(cacheDir)) {
    const dirs = fs.readdirSync(cacheDir).filter(d => d.startsWith("chromium-"));
    if (dirs.length > 0) {
      const chromiumDir = path.join(cacheDir, dirs[0], "chrome-linux", "chrome");
      if (fs.existsSync(chromiumDir)) {
        return chromiumDir;
      }
    }
  }

  throw new Error("找不到 Playwright Chromium，请运行: npx playwright install chromium");
}

async function isChromiumRunning(): Promise<boolean> {
  try {
    const response = await fetch(`http://localhost:${DEBUG_PORT}/json/version`);
    return response.ok;
  } catch {
    return false;
  }
}

async function startChromium(): Promise<void> {
  const chromiumPath = getChromiumPath();
  console.log(`启动 Chromium: ${chromiumPath}`);

  const proc = spawn(chromiumPath, [
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    `--disable-extensions-except=${EXTENSION_PATH}`,
    `--load-extension=${EXTENSION_PATH}`,
    "--no-first-run",
  ], {
    detached: true,
    stdio: "ignore",
  });

  proc.unref();

  // Wait for Chromium to start
  for (let i = 0; i < 30; i++) {
    if (await isChromiumRunning()) {
      console.log("Chromium 已启动");
      return;
    }
    await new Promise(r => setTimeout(r, 500));
  }

  throw new Error("Chromium 启动超时");
}

async function main() {
  console.log("=== TweetPins 扩展测试 ===\n");

  // Check if user data exists (has logged in before)
  if (!fs.existsSync(USER_DATA_DIR)) {
    console.log("错误：未找到用户数据目录");
    console.log("请先运行: bash scripts/setup-chromium.sh");
    console.log("并在浏览器中登录 x.com\n");
    process.exit(1);
  }

  // Start Chromium if not running
  if (!(await isChromiumRunning())) {
    console.log("Chromium 未运行，正在启动...");
    await startChromium();
  } else {
    console.log("Chromium 已在运行");
  }

  // Connect via CDP
  console.log("\n通过 CDP 连接...");
  const browser = await chromium.connectOverCDP(`http://localhost:${DEBUG_PORT}`);
  const context = browser.contexts()[0];

  if (!context) {
    console.log("错误：无法获取浏览器上下文");
    process.exit(1);
  }

  // Check extension
  console.log("\n检查扩展...");
  const workers = context.serviceWorkers();
  const extWorker = workers.find(w => w.url().includes("chrome-extension://"));

  if (extWorker) {
    const extId = extWorker.url().split("/")[2];
    console.log(`✓ 扩展已加载: ${extId}`);
  } else {
    // Wait for service worker
    console.log("等待扩展 service worker...");
    const sw = await context.waitForEvent("serviceworker", { timeout: 10000 }).catch(() => null);
    if (sw) {
      console.log(`✓ 扩展已加载: ${sw.url()}`);
    } else {
      console.log("⚠ 未检测到扩展 service worker");
    }
  }

  // Navigate to bookmarks
  let page = context.pages().find(p => p.url().includes("x.com"));
  if (!page) {
    page = await context.newPage();
  }

  console.log("\n打开 x.com/i/bookmarks...");
  await page.goto("https://x.com/i/bookmarks");
  await page.waitForTimeout(3000);

  const currentUrl = page.url();
  if (currentUrl.includes("login")) {
    console.log("\n❌ 未登录状态");
    console.log("请先运行: bash scripts/setup-chromium.sh");
    console.log("并在浏览器中登录 x.com\n");
  } else {
    console.log("✓ 已登录 x.com");
    console.log("\n=== 测试环境就绪 ===");
    console.log("- 浏览器运行中");
    console.log("- 扩展已加载");
    console.log("- 已登录 x.com");
  }

  // Don't close - let the browser stay open
  console.log("\n浏览器保持运行，可以进行手动测试");
  console.log("或运行自动化测试脚本");
}

main().catch(err => {
  console.error("错误:", err.message);
  process.exit(1);
});
