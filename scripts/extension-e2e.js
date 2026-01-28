#!/usr/bin/env node
/* eslint-disable no-console */
const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');
const { chromium } = require('playwright');

const args = process.argv.slice(2);

function hasFlag(flag) {
  return args.includes(flag);
}

function getOption(name, fallback) {
  const prefix = `--${name}=`;
  const withEquals = args.find(arg => arg.startsWith(prefix));
  if (withEquals) {
    return withEquals.slice(prefix.length);
  }
  const index = args.indexOf(`--${name}`);
  if (index !== -1 && index + 1 < args.length) {
    return args[index + 1];
  }
  return fallback;
}

if (hasFlag('--help')) {
  console.log(`
Usage: node scripts/extension-e2e.js [options]

Options:
  --no-build              Skip extension build step
  --with-api              Start extension-api (dev) before running
  --reconcile             Enable reconcile mode checkbox before starting
  --headless              Run Chrome headless (extensions may not work)
  --browser <name>         Browser to run: chrome|chromium (default: chrome)
  --no-wait-login         Skip waiting for manual X login
  --login-timeout <ms>     Max time to wait for X login (default: 600000)
  --keep-open             Keep browser open after run completes
  --timeout <ms>           Max time to wait for run completion (default: 180000)
  --user-data-dir <path>   Chrome profile directory (default: .pw-extension-profile)
  --extension-dir <path>   Extension dist directory (default: extension/dist)
  --chrome-path <path>     Explicit Chrome executable path
`);
  process.exit(0);
}

const rootDir = process.cwd();
const browserName = getOption('browser', 'chrome');
if (!['chrome', 'chromium'].includes(browserName)) {
  throw new Error(`Unsupported --browser value: ${browserName}`);
}
const extensionDir = path.resolve(
  rootDir,
  getOption('extension-dir', path.join('extension', 'dist')),
);
const userDataDir = path.resolve(
  rootDir,
  getOption(
    'user-data-dir',
    browserName === 'chromium' ? '.pw-extension-profile-chromium' : '.pw-extension-profile',
  ),
);
const timeoutMs = Number(getOption('timeout', '180000'));
const build = !hasFlag('--no-build');
const withApi = hasFlag('--with-api');
const reconcile = hasFlag('--reconcile');
const headless = hasFlag('--headless');
const waitLogin = !hasFlag('--no-wait-login');
const loginTimeoutMs = Number(getOption('login-timeout', '600000'));
const keepOpen = hasFlag('--keep-open');
const chromePath = getOption('chrome-path', null);

function runCommand(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...options });
  if (result.status !== 0) {
    throw new Error(`Command failed: ${cmd} ${cmdArgs.join(' ')}`);
  }
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function activateApp(appName) {
  if (process.platform !== 'darwin') return;
  try {
    spawnSync('osascript', ['-e', `tell application "${appName}" to activate`], {
      stdio: 'ignore',
    });
  } catch {
    // ignore activation errors
  }
}

async function waitForApiReady(timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch('http://localhost:3002/api/ingest/known-bookmarks');
      if (res.ok) return true;
    } catch {
      // ignore
    }
    await wait(500);
  }
  return false;
}

async function isApiAlreadyRunning() {
  try {
    const res = await fetch('http://localhost:3002/health');
    return res.ok;
  } catch {
    return false;
  }
}

async function isLoggedIn(context, page) {
  try {
    const cookies = await context.cookies('https://x.com');
    if (cookies.some(cookie => cookie.name === 'auth_token' || cookie.name === 'ct0')) {
      return true;
    }
  } catch {
    // ignore
  }
  try {
    const found = await page.evaluate(() => {
      return Boolean(
        document.querySelector('a[data-testid="AppTabBar_Profile_Link"]') ||
          document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]') ||
          document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]'),
      );
    });
    return Boolean(found);
  } catch {
    return false;
  }
}

async function waitForLogin(context, page, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isLoggedIn(context, page)) {
      return true;
    }
    await wait(1000);
  }
  return false;
}

async function run() {
  if (build) {
    console.log('[e2e] Building extension...');
    runCommand('npm', ['run', 'build'], { cwd: path.join(rootDir, 'extension') });
  }

  if (!fs.existsSync(extensionDir)) {
    throw new Error(`Extension dist not found: ${extensionDir}`);
  }

  let apiProc = null;
  if (withApi) {
    const alreadyRunning = await isApiAlreadyRunning();
    if (alreadyRunning) {
      console.log('[e2e] extension-api already running, skipping spawn');
    } else {
      console.log('[e2e] Starting extension-api...');
      apiProc = spawn('npm', ['run', 'dev'], {
        cwd: path.join(rootDir, 'extension-api'),
        stdio: 'inherit',
      });
      console.log('[e2e] Waiting for extension-api to become ready...');
      const ready = await waitForApiReady();
      if (!ready) {
        console.warn('[e2e] extension-api did not become ready within timeout');
      }
    }
  }

  const browserLabel = browserName === 'chromium' ? 'Chromium' : 'Chrome';
  console.log(`[e2e] Launching ${browserLabel}...`);
  const launchOptions = {
    headless,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
    ],
    viewport: null,
  };

  if (browserName === 'chrome') {
    if (chromePath) {
      launchOptions.executablePath = chromePath;
    } else {
      launchOptions.channel = 'chrome';
    }
  } else if (chromePath) {
    launchOptions.executablePath = chromePath;
  }

  const context = await chromium.launchPersistentContext(userDataDir, launchOptions);
  activateApp(browserLabel);

  console.log('[e2e] Opening x.com...');
  const loginPage = await context.newPage();
  await loginPage.goto('https://x.com', { waitUntil: 'domcontentloaded' });
  await loginPage.bringToFront();
  activateApp(browserLabel);

  if (waitLogin) {
    console.log('[e2e] Waiting for X login in the opened browser...');
    const ok = await waitForLogin(context, loginPage, loginTimeoutMs);
    if (!ok) {
      throw new Error('Timed out waiting for X login');
    }
    console.log('[e2e] Login detected, continuing...');
  }

  function resolveExtensionIdFromPreferences() {
    const prefPath = path.join(userDataDir, 'Default', 'Preferences');
    if (!fs.existsSync(prefPath)) return null;
    try {
      const prefs = JSON.parse(fs.readFileSync(prefPath, 'utf-8'));
      const settings = prefs?.extensions?.settings || {};
      const targetPath = path.resolve(extensionDir);
      for (const [id, info] of Object.entries(settings)) {
        const infoPath = info?.path ? path.resolve(info.path) : null;
        if (infoPath && infoPath === targetPath) {
          return id;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async function resolveExtensionIdFromExtensionsPage() {
    const extensionsPage = await context.newPage();
    try {
      await extensionsPage.goto('chrome://extensions/', { waitUntil: 'domcontentloaded' });
      const start = Date.now();
      while (Date.now() - start < 15000) {
        const id = await extensionsPage.evaluate(() => {
          const manager = document.querySelector('extensions-manager');
          const managerShadow = manager && manager.shadowRoot;
          if (!managerShadow) return null;
          const items = managerShadow.querySelectorAll('extensions-item');
          for (const item of items) {
            const itemShadow = item.shadowRoot;
            if (!itemShadow) continue;
            const nameEl = itemShadow.querySelector('#name');
            const name = nameEl && nameEl.textContent ? nameEl.textContent.trim() : '';
            if (name === 'TweetPins Extractor') {
              return item.getAttribute('id');
            }
          }
          return null;
        });
        if (id) return id;
        await wait(500);
      }
      return null;
    } catch {
      return null;
    } finally {
      await extensionsPage.close();
    }
  }

  let extensionId = null;
  const start = Date.now();
  while (!extensionId && Date.now() - start < 20000) {
    extensionId = resolveExtensionIdFromPreferences();
    if (!extensionId) {
      await wait(500);
    }
  }

  if (!extensionId) {
    console.warn('[e2e] Extension ID not found in Preferences, trying chrome://extensions');
    extensionId = await resolveExtensionIdFromExtensionsPage();
  }

  if (!extensionId) {
    console.warn('[e2e] Extension ID not found via chrome://extensions, falling back to service worker lookup');
    let serviceWorker = context
      .serviceWorkers()
      .find(worker => worker.url().startsWith('chrome-extension://'));
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    extensionId = new URL(serviceWorker.url()).host;
  }

  console.log(`[e2e] Extension ID: ${extensionId}`);

  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`, {
    waitUntil: 'domcontentloaded',
  });
  await page.bringToFront();
  activateApp(browserLabel);

  if (reconcile) {
    await page.locator('#reconcileMode').check();
  }

  await page.locator('#startBtn').click();

  const statusEl = page.locator('#status');
  const startedAt = Date.now();
  let finalText = '';
  while (Date.now() - startedAt < timeoutMs) {
    finalText = await statusEl.innerText();
    const match = finalText.match(/State:\\s*(\\w+)/);
    if (match) {
      const state = match[1];
      if (state === 'done' || state === 'stopped' || state === 'error') {
        break;
      }
    }
    await wait(1000);
  }

  console.log('[e2e] Final status:');
  console.log(finalText || '(no status)');

  if (!keepOpen) {
    await context.close();
  } else {
    console.log('[e2e] keep-open enabled; browser left running');
  }

  if (apiProc) {
    apiProc.kill('SIGTERM');
  }
}

run().catch(err => {
  console.error('[e2e] Failed:', err);
  process.exit(1);
});
