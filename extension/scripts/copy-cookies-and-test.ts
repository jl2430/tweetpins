#!/usr/bin/env npx tsx
/**
 * Copy cookies from Chrome to Chromium and test extension
 *
 * Chrome's cookies are stored in SQLite: ~/.config/google-chrome/Default/Cookies
 * We extract x.com cookies and inject them into Chromium via Playwright
 */
import { chromium, type BrowserContext } from "playwright";
import path from "path";
import { execSync } from "child_process";
import fs from "fs";

const EXTENSION_PATH = path.resolve(__dirname, "..");
const CHROME_COOKIES_PATH = path.join(process.env.HOME!, ".config/google-chrome/Default/Cookies");
const USER_DATA_DIR = "/tmp/chromium-with-cookies";

interface CookieRow {
  host_key: string;
  name: string;
  value: string;
  path: string;
  expires_utc: number;
  is_secure: number;
  is_httponly: number;
  samesite: number;
}

async function extractChromeCookies(): Promise<any[]> {
  console.log("从 Chrome 提取 x.com cookies...");

  // Chrome encrypts cookies on Linux, we need to decrypt them
  // For simplicity, let's try using a Python script with secretstorage

  const pythonScript = `
import sqlite3
import os
import json

# Chrome cookies path
cookies_path = os.path.expanduser("~/.config/google-chrome/Default/Cookies")

# Copy to temp to avoid locking issues
import shutil
temp_path = "/tmp/chrome_cookies_copy.db"
shutil.copy2(cookies_path, temp_path)

conn = sqlite3.connect(temp_path)
cursor = conn.cursor()

# Get x.com and twitter.com cookies
cursor.execute("""
    SELECT host_key, name, path, expires_utc, is_secure, is_httponly, samesite, encrypted_value
    FROM cookies
    WHERE host_key LIKE '%x.com%' OR host_key LIKE '%twitter.com%'
""")

cookies = []
for row in cursor.fetchall():
    host_key, name, path, expires_utc, is_secure, is_httponly, samesite, encrypted_value = row

    # Note: encrypted_value needs decryption on Linux
    # For now, we'll try to use the session another way
    cookies.append({
        "host": host_key,
        "name": name,
        "path": path,
        "expires": expires_utc,
        "secure": bool(is_secure),
        "httpOnly": bool(is_httponly),
    })

conn.close()
os.remove(temp_path)

print(json.dumps(cookies))
`;

  try {
    const result = execSync(`python3 -c '${pythonScript}'`, { encoding: "utf-8" });
    const cookies = JSON.parse(result);
    console.log(`  找到 ${cookies.length} 个 cookies`);
    return cookies;
  } catch (err) {
    console.log("  无法直接提取 cookies (Chrome 加密)");
    return [];
  }
}

async function copyProfileAndDecrypt(): Promise<boolean> {
  console.log("\n复制 Chrome 配置文件...");

  // Remove old directory
  if (fs.existsSync(USER_DATA_DIR)) {
    fs.rmSync(USER_DATA_DIR, { recursive: true });
  }
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });

  const chromeDefault = path.join(process.env.HOME!, ".config/google-chrome/Default");
  const targetDefault = path.join(USER_DATA_DIR, "Default");

  // Copy essential files for session
  const filesToCopy = [
    "Cookies",
    "Login Data",
    "Web Data",
    "Preferences",
    "Secure Preferences",
    "Local Storage",
    "Session Storage",
    "IndexedDB",
  ];

  fs.mkdirSync(targetDefault, { recursive: true });

  for (const file of filesToCopy) {
    const src = path.join(chromeDefault, file);
    const dest = path.join(targetDefault, file);

    if (fs.existsSync(src)) {
      try {
        if (fs.statSync(src).isDirectory()) {
          execSync(`cp -r "${src}" "${dest}"`);
        } else {
          fs.copyFileSync(src, dest);
        }
        console.log(`  ✓ 复制 ${file}`);
      } catch (err) {
        console.log(`  ✗ 无法复制 ${file}`);
      }
    }
  }

  // Also copy Local State from parent directory
  const localStateSrc = path.join(process.env.HOME!, ".config/google-chrome/Local State");
  const localStateDest = path.join(USER_DATA_DIR, "Local State");
  if (fs.existsSync(localStateSrc)) {
    fs.copyFileSync(localStateSrc, localStateDest);
    console.log("  ✓ 复制 Local State");
  }

  return true;
}

async function main() {
  console.log("=== 复制 Chrome 登录状态到 Chromium ===\n");
  console.log(`扩展路径: ${EXTENSION_PATH}`);

  // Copy Chrome profile data
  await copyProfileAndDecrypt();

  console.log("\n启动 Chromium (使用复制的配置 + 扩展)...");

  const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });

  console.log("Chromium 已启动");

  // Wait for extension service worker
  console.log("\n等待扩展加载...");
  let serviceWorker = context.serviceWorkers()[0];
  if (!serviceWorker) {
    try {
      serviceWorker = await context.waitForEvent("serviceworker", { timeout: 10000 });
    } catch {
      console.log("⚠ 未检测到扩展 service worker");
    }
  }

  if (serviceWorker) {
    const extensionId = serviceWorker.url().split("/")[2];
    console.log(`✓ 扩展已加载! ID: ${extensionId}`);
  }

  // Navigate to bookmarks
  const page = context.pages()[0] || await context.newPage();
  console.log("\n打开 x.com/i/bookmarks...");
  await page.goto("https://x.com/i/bookmarks");
  await page.waitForTimeout(5000);

  const currentUrl = page.url();
  if (currentUrl.includes("login")) {
    console.log("\n⚠ 登录状态未能复制成功 (Chrome cookies 已加密)");
    console.log("需要在此 Chromium 中登录一次，之后会保存到配置中");
  } else {
    console.log("✓ 登录状态复制成功!");
  }

  console.log("\n浏览器将保持打开 180 秒...");
  await new Promise(r => setTimeout(r, 180000));

  await context.close();
}

main().catch(console.error);
