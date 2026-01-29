#!/usr/bin/env npx tsx
/**
 * Development server with hot reload for Chrome extension.
 *
 * Usage:
 *   1. Start Chrome with: google-chrome --remote-debugging-port=9222 --user-data-dir="/tmp/chrome-debug"
 *   2. Load extension manually once: chrome://extensions -> Load unpacked -> select extension/
 *   3. Run: npm run dev
 *
 * On file changes, the extension will auto-reload.
 */

import { watch } from "chokidar";
import { spawn, type ChildProcess } from "child_process";
import { WebSocket } from "ws";

const CDP_PORT = 9222;
const WATCH_DIR = "dist";
const DEBOUNCE_MS = 300;

interface CDPTarget {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

let esbuildProcess: ChildProcess | null = null;
let reloadTimeout: NodeJS.Timeout | null = null;

async function getCDPTargets(): Promise<CDPTarget[]> {
  const res = await fetch(`http://localhost:${CDP_PORT}/json`);
  return res.json();
}

async function getExtensionTarget(): Promise<CDPTarget | null> {
  const targets = await getCDPTargets();
  // Find our extension's service worker
  return (
    targets.find(
      (t) =>
        t.type === "service_worker" &&
        t.url.includes("tweetpins") &&
        t.title.includes("TweetPins")
    ) || null
  );
}

async function getXcomTabs(): Promise<CDPTarget[]> {
  const targets = await getCDPTargets();
  return targets.filter(
    (t) =>
      t.type === "page" &&
      (t.url.includes("x.com/i/bookmarks") ||
        t.url.includes("twitter.com/i/bookmarks"))
  );
}

async function sendCDPCommand(
  wsUrl: string,
  method: string,
  params: Record<string, unknown> = {}
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = Date.now();

    ws.on("open", () => {
      ws.send(JSON.stringify({ id, method, params }));
    });

    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.id === id) {
        ws.close();
        if (msg.error) {
          reject(new Error(msg.error.message));
        } else {
          resolve(msg.result);
        }
      }
    });

    ws.on("error", reject);

    setTimeout(() => {
      ws.close();
      reject(new Error("CDP command timeout"));
    }, 5000);
  });
}

async function reloadExtension(): Promise<void> {
  try {
    const extTarget = await getExtensionTarget();
    if (!extTarget?.webSocketDebuggerUrl) {
      console.log(
        "\x1b[33m[reload]\x1b[0m Extension not found. Make sure it's loaded in Chrome."
      );
      return;
    }

    // Reload the service worker by navigating to chrome.runtime.reload()
    // We execute Runtime.evaluate to call chrome.runtime.reload()
    await sendCDPCommand(extTarget.webSocketDebuggerUrl, "Runtime.evaluate", {
      expression: "chrome.runtime.reload()",
      awaitPromise: false,
    });

    console.log("\x1b[32m[reload]\x1b[0m Extension reloaded");

    // Also reload any open x.com/bookmarks tabs
    await reloadXcomTabs();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Connection closed is expected when extension reloads
    if (!msg.includes("closed") && !msg.includes("ECONNREFUSED")) {
      console.log(`\x1b[33m[reload]\x1b[0m Warning: ${msg}`);
    }
  }
}

async function reloadXcomTabs(): Promise<void> {
  try {
    const tabs = await getXcomTabs();
    for (const tab of tabs) {
      if (tab.webSocketDebuggerUrl) {
        try {
          await sendCDPCommand(tab.webSocketDebuggerUrl, "Page.reload", {});
          console.log(`\x1b[36m[reload]\x1b[0m Reloaded tab: ${tab.title}`);
        } catch {
          // Tab might have navigated away
        }
      }
    }
  } catch {
    // Ignore errors when reloading tabs
  }
}

function startEsbuildWatch(): void {
  console.log("\x1b[34m[esbuild]\x1b[0m Starting watch mode...");

  esbuildProcess = spawn(
    "npm",
    ["run", "build", "--", "--watch"],
    {
      stdio: "inherit",
      shell: true,
    }
  );

  esbuildProcess.on("error", (err) => {
    console.error("\x1b[31m[esbuild]\x1b[0m Error:", err.message);
  });

  esbuildProcess.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`\x1b[31m[esbuild]\x1b[0m Exited with code ${code}`);
    }
  });
}

function startWatcher(): void {
  console.log(`\x1b[34m[watch]\x1b[0m Watching ${WATCH_DIR}/ for changes...`);

  const watcher = watch(WATCH_DIR, {
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 100,
      pollInterval: 50,
    },
  });

  watcher.on("change", (path) => {
    console.log(`\x1b[90m[change]\x1b[0m ${path}`);

    // Debounce reload
    if (reloadTimeout) {
      clearTimeout(reloadTimeout);
    }
    reloadTimeout = setTimeout(() => {
      void reloadExtension();
    }, DEBOUNCE_MS);
  });

  watcher.on("error", (err) => {
    console.error("\x1b[31m[watch]\x1b[0m Error:", err.message);
  });
}

async function checkChromeConnection(): Promise<boolean> {
  try {
    await getCDPTargets();
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log("\x1b[1m=== TweetPins Extension Dev Server ===\x1b[0m\n");

  // Check Chrome connection
  const connected = await checkChromeConnection();
  if (!connected) {
    console.log("\x1b[33m[warning]\x1b[0m Chrome not detected on port 9222.");
    console.log("Start Chrome with:");
    console.log(
      '  google-chrome --remote-debugging-port=9222 --user-data-dir="/tmp/chrome-debug"\n'
    );
    console.log("Continuing anyway - will retry on file changes.\n");
  } else {
    console.log("\x1b[32m[connected]\x1b[0m Chrome detected on port 9222\n");

    const extTarget = await getExtensionTarget();
    if (extTarget) {
      console.log(`\x1b[32m[extension]\x1b[0m Found: ${extTarget.title}\n`);
    } else {
      console.log("\x1b[33m[warning]\x1b[0m Extension not loaded yet.");
      console.log("Load it at: chrome://extensions -> Load unpacked\n");
    }
  }

  // Start esbuild watch
  startEsbuildWatch();

  // Wait a bit for initial build
  await new Promise((r) => setTimeout(r, 1000));

  // Start file watcher
  startWatcher();

  console.log("\n\x1b[32m[ready]\x1b[0m Watching for changes. Press Ctrl+C to stop.\n");

  // Handle cleanup
  process.on("SIGINT", () => {
    console.log("\n\x1b[34m[cleanup]\x1b[0m Shutting down...");
    if (esbuildProcess) {
      esbuildProcess.kill();
    }
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
