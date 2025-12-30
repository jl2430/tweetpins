const EXT_SOURCE = "x-bookmark-extension";
const DB_NAME = "x-bookmark-extension";
const DB_VERSION = 1;

// Local API configuration
const API_BASE_URL = "http://localhost:3002/api";
const ENABLE_LOCAL_API = true;
const DISABLE_INDEXEDDB = true; // Only use local API, skip IndexedDB

type PageEventMessage =
  | {
      source: typeof EXT_SOURCE;
      type: "PAGE_LOG";
      payload: { level: "debug" | "info" | "warn" | "error"; message: string };
    }
  | {
      source: typeof EXT_SOURCE;
      type: "TEMPLATE_CAPTURED";
      payload: { template: BookmarksRequestTemplate };
    }
  | {
      source: typeof EXT_SOURCE;
      type: "BOOKMARKS_PAGE";
      payload: BookmarksPagePayload;
    }
  | { source: typeof EXT_SOURCE; type: "STATE"; payload: PageStatePayload };

interface BookmarksRequestTemplate {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
}

interface TweetRecord {
  id: string;
  url: string;
  author: {
    username: string;
    displayName: string;
    avatarUrl?: string;
    verified: boolean;
  };
  content: {
    text: string;
    html?: string;
  };
  metadata: {
    createdAt: string;
    likeCount: number;
    retweetCount: number;
    replyCount: number;
    viewCount?: number;
    bookmarkCount?: number;
  };
  media: Array<{
    type: "photo" | "video" | "gif";
    url: string;
    thumbnail?: string;
  }>;
  relationships: {
    isReply: boolean;
    replyToId?: string;
    replyToUsername?: string;
    quotedTweetId?: string;
    conversationId?: string;
  };
  extractedAt: string;
  hash: string;
}

interface BookmarkRecord {
  id: string;
  tweetId: string;
  bookmarkedAt: string;
  sortIndex?: string;
  relatedTweetIds: string[];
  isFullyExtracted: boolean;
  extractionStatus: {
    mainTweet: boolean;
    quotedTweets: boolean;
    conversationThread: boolean;
  };
  lastUpdated: string;
  errors?: string[];
}

interface BookmarksPagePayload {
  cursor: string | null;
  terminated: boolean;
  tweets: TweetRecord[];
  sortIndexByTweetId: Record<string, string>;
  stats: {
    newTweetIds: number;
    totalSeenTweetIds: number;
    requestCount: number;
  };
}

interface PageStatePayload {
  state:
    | "idle"
    | "waiting_for_template"
    | "running"
    | "stopped"
    | "done"
    | "error";
  message?: string;
  cursor?: string | null;
}

type MetaKey = "progress" | "bookmarksTemplate";

type ProgressMeta = {
  running: boolean;
  state: PageStatePayload["state"];
  message?: string;
  lastCursor: string | null;
  pages: number;
  updatedAt: string | null;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("tweets")) {
        db.createObjectStore("tweets", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("bookmarks")) {
        db.createObjectStore("bookmarks", { keyPath: "tweetId" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });

  return dbPromise;
}

async function getMeta<T>(key: MetaKey): Promise<T | null> {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction("meta", "readonly");
    const store = tx.objectStore("meta");
    const req = store.get(key);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const value = req.result?.value ?? null;
      resolve(value as T | null);
    };
  });
}

async function setMeta<T>(key: MetaKey, value: T): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("meta", "readwrite");
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => resolve();
    tx.objectStore("meta").put({ key, value });
  });
}

async function countStore(storeName: "tweets" | "bookmarks"): Promise<number> {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).count();
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

function buildBookmarkFromTweet(
  tweet: TweetRecord,
  sortIndex?: string,
): BookmarkRecord {
  const nowIso = new Date().toISOString();
  const relatedTweetIds: string[] = [];

  if (tweet.relationships.replyToId) {
    relatedTweetIds.push(tweet.relationships.replyToId);
  }
  if (tweet.relationships.quotedTweetId) {
    relatedTweetIds.push(tweet.relationships.quotedTweetId);
  }

  const conversationThreadComplete = !tweet.relationships.isReply;
  const quotesComplete = !tweet.relationships.quotedTweetId;

  return {
    id: `bookmark_${tweet.id}`,
    tweetId: tweet.id,
    bookmarkedAt: nowIso,
    sortIndex,
    relatedTweetIds,
    isFullyExtracted: conversationThreadComplete && quotesComplete,
    extractionStatus: {
      mainTweet: true,
      quotedTweets: quotesComplete,
      conversationThread: conversationThreadComplete,
    },
    lastUpdated: nowIso,
  };
}

async function upsertBookmarksPage(
  payload: BookmarksPagePayload,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["tweets", "bookmarks"], "readwrite");
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => resolve();

    const tweetsStore = tx.objectStore("tweets");
    const bookmarksStore = tx.objectStore("bookmarks");

    for (const tweet of payload.tweets) {
      tweetsStore.put(tweet);
      const sortIndex = payload.sortIndexByTweetId[tweet.id];
      bookmarksStore.put(buildBookmarkFromTweet(tweet, sortIndex));
    }
  });
}

async function clearAllData(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["tweets", "bookmarks", "meta"], "readwrite");
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => resolve();
    tx.objectStore("tweets").clear();
    tx.objectStore("bookmarks").clear();
    tx.objectStore("meta").clear();
  });
}

async function iterateStoreNdjson(
  storeName: "tweets" | "bookmarks",
): Promise<string> {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const parts: string[] = [];
    const req = store.openCursor();

    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor: IDBCursorWithValue | null = req.result;
      if (!cursor) {
        resolve(parts.join(""));
        return;
      }
      parts.push(`${JSON.stringify(cursor.value)}\n`);
      cursor.continue();
    };
  });
}

async function downloadText(filename: string, text: string): Promise<void> {
  const blob = new Blob([text], { type: "application/x-ndjson" });
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({ url, filename, saveAs: true });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

async function findOrCreateBookmarksTabId(): Promise<number> {
  const tabs = await chrome.tabs.query({
    url: ["https://x.com/i/bookmarks*", "https://twitter.com/i/bookmarks*"],
  });

  for (const tab of tabs) {
    if (typeof tab.id === "number") return tab.id;
  }

  const created = await chrome.tabs.create({
    url: "https://x.com/i/bookmarks",
  });
  if (typeof created.id !== "number") {
    throw new Error("Failed to create bookmarks tab");
  }
  await waitForTabComplete(created.id, 30000);
  return created.id;
}

async function waitForTabComplete(
  tabId: number,
  timeoutMs: number,
): Promise<void> {
  const existing = await chrome.tabs.get(tabId);
  if (existing?.status === "complete") return;

  await new Promise<void>((resolve, reject) => {
    let timeoutId: number;
    const onUpdated = (updatedTabId: number, changeInfo: any) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status !== "complete") return;
      clearTimeout(timeoutId);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };

    timeoutId = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Timed out waiting for bookmarks tab to load"));
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function sendCommandToBookmarksTab(payload: any): Promise<void> {
  const tabId = await findOrCreateBookmarksTabId();
  try {
    await chrome.tabs.sendMessage(tabId, { type: "EXT_COMMAND", payload });
  } catch {
    await waitForTabComplete(tabId, 15000);
    await chrome.tabs.sendMessage(tabId, { type: "EXT_COMMAND", payload });
  }
}

async function sendToLocalApi(endpoint: string, data: unknown): Promise<void> {
  if (!ENABLE_LOCAL_API) return;

  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      console.warn(`[API] POST ${endpoint} failed: ${response.status}`);
    } else {
      const result = await response.json();
      console.log(`[API] POST ${endpoint} success:`, result);
    }
  } catch (err) {
    console.warn(`[API] POST ${endpoint} error:`, err);
    // Continue - IndexedDB is primary storage, API is secondary
  }
}

async function handlePageEvent(event: PageEventMessage): Promise<void> {
  if (event.type === "TEMPLATE_CAPTURED") {
    await setMeta<BookmarksRequestTemplate>(
      "bookmarksTemplate",
      event.payload.template,
    );
    return;
  }

  if (event.type === "BOOKMARKS_PAGE") {
    // Save to IndexedDB (if enabled)
    if (!DISABLE_INDEXEDDB) {
      await upsertBookmarksPage(event.payload);
    }

    const existingProgress = (await getMeta<ProgressMeta>("progress")) || {
      running: false,
      state: "idle",
      lastCursor: null,
      pages: 0,
      updatedAt: null,
    };

    const updated: ProgressMeta = {
      ...existingProgress,
      lastCursor: event.payload.cursor,
      pages: existingProgress.pages + 1,
      updatedAt: new Date().toISOString(),
    };
    await setMeta<ProgressMeta>("progress", updated);

    // Send to local API
    await sendToLocalApi("/ingest/page", event.payload);
    return;
  }

  if (event.type === "STATE") {
    const existingProgress = (await getMeta<ProgressMeta>("progress")) || {
      running: false,
      state: "idle",
      lastCursor: null,
      pages: 0,
      updatedAt: null,
    };

    const updated: ProgressMeta = {
      ...existingProgress,
      running:
        event.payload.state === "running" ||
        event.payload.state === "waiting_for_template",
      state: event.payload.state,
      message: event.payload.message,
      lastCursor: event.payload.cursor ?? existingProgress.lastCursor,
      updatedAt: new Date().toISOString(),
    };
    await setMeta<ProgressMeta>("progress", updated);

    // Send state to local API
    await sendToLocalApi("/ingest/state", {
      state: event.payload.state,
      message: event.payload.message,
      cursor: event.payload.cursor,
      pages: updated.pages,
    });
    return;
  }
}

chrome.runtime.onMessage.addListener(
  (message: any, _sender: any, sendResponse: any) => {
    void (async () => {
      try {
        if (message?.type === "INJECT_PAGE_SCRIPT") {
          const tabId = _sender?.tab?.id;
          if (typeof tabId !== "number") {
            sendResponse({ ok: false, error: "Missing sender tabId" });
            return;
          }

          await chrome.scripting.executeScript({
            target: { tabId },
            files: ["dist/pageScript.js"],
            world: "MAIN",
          });

          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "PAGE_EVENT") {
          await handlePageEvent(message.payload as PageEventMessage);
          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "CONTENT_SCRIPT_READY") {
          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "UI_GET_STATUS") {
          const progress = (await getMeta<ProgressMeta>("progress")) || {
            running: false,
            state: "idle",
            lastCursor: null,
            pages: 0,
            updatedAt: null,
          };
          const tweets = await countStore("tweets");
          const bookmarks = await countStore("bookmarks");
          sendResponse({
            ok: true,
            status: {
              running: progress.running,
              state: progress.state,
              message: progress.message,
              lastCursor: progress.lastCursor,
              pages: progress.pages,
              tweets,
              bookmarks,
              updatedAt: progress.updatedAt,
            },
          });
          return;
        }

        if (message?.type === "UI_START") {
          const template =
            await getMeta<BookmarksRequestTemplate>("bookmarksTemplate");
          const progress = await getMeta<ProgressMeta>("progress");
          const resume = {
            cursor: progress?.lastCursor ?? null,
            template,
          };

          await setMeta<ProgressMeta>("progress", {
            running: true,
            state: template ? "running" : "waiting_for_template",
            message: template
              ? "Running…"
              : "Waiting for initial Bookmarks request…",
            lastCursor: resume.cursor ?? null,
            pages: progress?.pages ?? 0,
            updatedAt: new Date().toISOString(),
          });

          await sendCommandToBookmarksTab({
            command: "START",
            options: message.payload?.options,
            resume,
          });

          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "UI_STOP") {
          await sendCommandToBookmarksTab({ command: "STOP" });
          const progress = (await getMeta<ProgressMeta>("progress")) || {
            running: false,
            state: "idle",
            lastCursor: null,
            pages: 0,
            updatedAt: null,
          };
          await setMeta<ProgressMeta>("progress", {
            ...progress,
            running: false,
            state: "stopped",
            message: "Stopped by user",
            updatedAt: new Date().toISOString(),
          });
          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "UI_EXPORT") {
          const kind =
            message.payload?.kind === "bookmarks" ? "bookmarks" : "tweets";
          const ndjson = await iterateStoreNdjson(kind);
          await downloadText(`${kind}.ndjson`, ndjson);
          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "UI_CLEAR") {
          await clearAllData();
          sendResponse({ ok: true });
          return;
        }

        sendResponse({ ok: false, error: "Unknown message" });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: message });
      }
    })();

    return true;
  },
);
