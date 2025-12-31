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
      type: "DETAIL_TEMPLATE_CAPTURED";
      payload: { template: BookmarksRequestTemplate };
    }
  | {
      source: typeof EXT_SOURCE;
      type: "BOOKMARKS_PAGE";
      payload: BookmarksPagePayload;
    }
  | {
      source: typeof EXT_SOURCE;
      type: "PARENT_TWEET_RESULT";
      payload: ParentTweetResultPayload;
    }
  | { source: typeof EXT_SOURCE; type: "STATE"; payload: PageStatePayload };

interface ParentTweetResultPayload {
  parentId: string;
  tweet: TweetRecord | null;
  error?: string;
}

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
  quotedTweets?: TweetRecord[];
  sortIndexByTweetId: Record<string, string>;
  stats: {
    newTweetIds: number;
    newQuotedTweetIds?: number;
    totalSeenTweetIds: number;
    requestCount: number;
  };
}

interface PageStatePayload {
  state:
    | "idle"
    | "waiting_for_template"
    | "running"
    | "phase2_waiting"
    | "phase2_running"
    | "stopped"
    | "done"
    | "error";
  message?: string;
  cursor?: string | null;
}

type MetaKey = "progress" | "bookmarksTemplate" | "tweetDetailTemplate";

type ProgressMeta = {
  running: boolean;
  state: PageStatePayload["state"];
  message?: string;
  lastCursor: string | null;
  pages: number;
  updatedAt: string | null;
};

type Phase2WorkerMeta = {
  running: boolean;
  tabId: number | null;
  currentParentId: string | null;
  fetched: number;
  failed: number;
  updatedAt: string | null;
};

type ExtendedMetaKey = MetaKey | "phase2Worker";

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

async function getMeta<T>(key: ExtendedMetaKey): Promise<T | null> {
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

async function setMeta<T>(key: ExtendedMetaKey, value: T): Promise<void> {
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

function isBookmarksTabUrl(url: string | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith("https://x.com/i/bookmarks") ||
    url.startsWith("https://twitter.com/i/bookmarks")
  );
}

function safeString(value: unknown, fallback: string = ""): string {
  return typeof value === "string" ? value : fallback;
}

// Twitter Snowflake epoch: 2010-11-04 01:42:54.657 UTC
const TWITTER_EPOCH = 1288834974657n;

function snowflakeToDate(snowflake: string): Date | null {
  try {
    const id = BigInt(snowflake);
    const timestamp = Number((id >> 22n) + TWITTER_EPOCH);
    return new Date(timestamp);
  } catch {
    return null;
  }
}

function buildBookmarkFromTweet(
  tweet: TweetRecord,
  sortIndex?: string,
  extractedQuotedTweetIds?: Set<string>,
): BookmarkRecord {
  // Calculate bookmarkedAt from sortIndex (Snowflake ID) if available
  const bookmarkedAt = sortIndex
    ? (snowflakeToDate(sortIndex)?.toISOString() || new Date().toISOString())
    : new Date().toISOString();
  const nowIso = new Date().toISOString();
  const relatedTweetIds: string[] = [];

  if (tweet.relationships.replyToId) {
    relatedTweetIds.push(tweet.relationships.replyToId);
  }
  if (tweet.relationships.quotedTweetId) {
    relatedTweetIds.push(tweet.relationships.quotedTweetId);
  }

  const conversationThreadComplete = !tweet.relationships.isReply;
  // Check if quoted tweet was successfully extracted
  const hasQuotedTweet = Boolean(tweet.relationships.quotedTweetId);
  const quotedTweetExtracted = hasQuotedTweet
    ? extractedQuotedTweetIds?.has(tweet.relationships.quotedTweetId!) ?? false
    : true;

  return {
    id: `bookmark_${tweet.id}`,
    tweetId: tweet.id,
    bookmarkedAt,
    sortIndex,
    relatedTweetIds,
    isFullyExtracted: conversationThreadComplete && quotedTweetExtracted,
    extractionStatus: {
      mainTweet: true,
      quotedTweets: quotedTweetExtracted,
      conversationThread: conversationThreadComplete,
    },
    lastUpdated: nowIso,
  };
}

async function upsertBookmarksPage(
  payload: BookmarksPagePayload,
): Promise<void> {
  const db = await openDb();

  // Build set of extracted quoted tweet IDs
  const extractedQuotedTweetIds = new Set<string>();
  for (const qt of payload.quotedTweets || []) {
    extractedQuotedTweetIds.add(qt.id);
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["tweets", "bookmarks"], "readwrite");
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => resolve();

    const tweetsStore = tx.objectStore("tweets");
    const bookmarksStore = tx.objectStore("bookmarks");

    // Store main tweets and bookmarks
    for (const tweet of payload.tweets) {
      tweetsStore.put(tweet);
      const sortIndex = payload.sortIndexByTweetId[tweet.id];
      bookmarksStore.put(
        buildBookmarkFromTweet(tweet, sortIndex, extractedQuotedTweetIds),
      );
    }

    // Store quoted tweets (not as bookmarks, just as tweets)
    for (const quotedTweet of payload.quotedTweets || []) {
      tweetsStore.put(quotedTweet);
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

// Track pending API requests
let pendingApiRequests = 0;

async function sendToLocalApi(endpoint: string, data: unknown): Promise<void> {
  if (!ENABLE_LOCAL_API) return;

  pendingApiRequests++;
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
  } finally {
    pendingApiRequests--;
  }
}

async function waitForPendingApiRequests(timeoutMs: number = 10000): Promise<void> {
  const start = Date.now();
  while (pendingApiRequests > 0 && Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (pendingApiRequests > 0) {
    console.warn(`[background] Timeout waiting for ${pendingApiRequests} pending API requests`);
  }
}

function buildParentFetchUrl(parentId: string): string {
  return `https://x.com/i/web/status/${parentId}?x_bookmark_parent_fetch=1`;
}

async function updatePhase2Worker(update: Partial<Phase2WorkerMeta>): Promise<Phase2WorkerMeta> {
  const current = (await getMeta<Phase2WorkerMeta>("phase2Worker")) || {
    running: false,
    tabId: null,
    currentParentId: null,
    fetched: 0,
    failed: 0,
    updatedAt: null,
  };

  const updated: Phase2WorkerMeta = {
    ...current,
    ...update,
    updatedAt: new Date().toISOString(),
  };

  await setMeta<Phase2WorkerMeta>("phase2Worker", updated);
  return updated;
}

async function endPhase2Worker(): Promise<void> {
  const worker = (await getMeta<Phase2WorkerMeta>("phase2Worker")) || null;
  if (worker?.tabId) {
    try {
      await chrome.tabs.remove(worker.tabId);
    } catch {
      // Ignore
    }
  }

  await updatePhase2Worker({
    running: false,
    tabId: null,
    currentParentId: null,
  });
}

async function stopPhase2Worker(message: string): Promise<void> {
  await endPhase2Worker();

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
    message,
    updatedAt: new Date().toISOString(),
  });
}

async function phase2WorkerTick(): Promise<void> {
  if (!ENABLE_LOCAL_API) return;

  const worker = (await getMeta<Phase2WorkerMeta>("phase2Worker")) || null;
  if (!worker?.running) return;
  if (worker.currentParentId) {
    return;
  }

  let queueRes: Response;
  try {
    queueRes = await fetch(`${API_BASE_URL}/ingest/parent-queue?limit=1`);
  } catch (err) {
    console.error("[background] Phase 2: failed to query parent queue:", err);
    await stopPhase2Worker("Phase 2 error: failed to query parent queue");
    return;
  }

  let queueJson: any;
  try {
    queueJson = await queueRes.json();
  } catch {
    console.error("[background] Phase 2: invalid parent queue JSON");
    await stopPhase2Worker("Phase 2 error: invalid parent queue response");
    return;
  }

  const next = Array.isArray(queueJson?.pending) ? queueJson.pending[0] : null;
  const parentId = safeString(next?.parentId);

  if (!parentId) {
    console.log("[background] Phase 2 complete (no pending parents)");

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
      state: "done",
      message: `Phase 2 complete: ${worker.fetched} fetched, ${worker.failed} failed`,
      updatedAt: new Date().toISOString(),
    });

    await endPhase2Worker();
    return;
  }

  const url = buildParentFetchUrl(parentId);

  let tabId = worker.tabId;
  try {
    if (typeof tabId !== "number") {
      const created = await chrome.tabs.create({ url, active: false });
      tabId = typeof created.id === "number" ? created.id : null;
    } else {
      await chrome.tabs.update(tabId, { url });
    }
  } catch (err) {
    console.error("[background] Phase 2: failed to open/update tweet tab:", err);
    await stopPhase2Worker("Phase 2 error: failed to open tweet tab");
    return;
  }

  await updatePhase2Worker({
    tabId,
    currentParentId: parentId,
  });

  const progress = (await getMeta<ProgressMeta>("progress")) || {
    running: false,
    state: "idle",
    lastCursor: null,
    pages: 0,
    updatedAt: null,
  };

  await setMeta<ProgressMeta>("progress", {
    ...progress,
    running: true,
    state: "phase2_running",
    message: `Phase 2: fetching parent ${parentId} (${worker.fetched} fetched, ${worker.failed} failed)`,
    updatedAt: new Date().toISOString(),
  });
}

async function startPhase2Worker(): Promise<void> {
  if (!ENABLE_LOCAL_API) return;
  const worker = (await getMeta<Phase2WorkerMeta>("phase2Worker")) || null;
  if (worker?.running) return;

  await updatePhase2Worker({
    running: true,
    tabId: null,
    currentParentId: null,
    fetched: 0,
    failed: 0,
  });

  await phase2WorkerTick();
}

async function checkAndStartPhase2(): Promise<void> {
  console.log("[background] Checking for pending parent tweets...");

  // Wait for all pending API requests to finish
  await waitForPendingApiRequests();

  // Give API a moment to process
  await new Promise((r) => setTimeout(r, 1000));

  // Check parent queue
  try {
    const res = await fetch(`${API_BASE_URL}/ingest/parent-queue?limit=1`);
    const result = await res.json();

    // If we have failures (e.g. earlier 403s), rebuild/requeue from bookmarks so they can be retried.
    if (result?.stats?.failed > 0) {
      console.log(
        `[background] Phase 2: ${result.stats.failed} failed parents detected; rebuilding queue for retry...`,
      );
      try {
        await fetch(`${API_BASE_URL}/ingest/build-parent-queue`, { method: "POST" });
      } catch (err) {
        console.warn("[background] Phase 2: failed to rebuild queue:", err);
      }
    }

    const res2 = await fetch(`${API_BASE_URL}/ingest/parent-queue?limit=1`);
    const result2 = await res2.json();

    if (result2.pending && result2.pending.length > 0) {
      console.log(
        `[background] Found ${result2.stats.pending} pending parents, starting Phase 2 (navigation capture)...`,
      );

      await setMeta<ProgressMeta>("progress", {
        running: true,
        state: "phase2_running",
        message: `Starting Phase 2: ${result2.stats.pending} parent tweets to fetch`,
        lastCursor: null,
        pages: 0,
        updatedAt: new Date().toISOString(),
      });

      await startPhase2Worker();
      return;
    }

    console.log("[background] No pending parents, extraction complete");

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
      state: "done",
      message: "Extraction complete (no parent tweets needed)",
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[background] Error checking parent queue:", err);
  }
}

async function handlePageEvent(event: PageEventMessage, senderUrl?: string): Promise<void> {
  const fromBookmarksTab = isBookmarksTabUrl(senderUrl);

  if (event.type === "TEMPLATE_CAPTURED") {
    if (!fromBookmarksTab) return;
    await setMeta<BookmarksRequestTemplate>(
      "bookmarksTemplate",
      event.payload.template,
    );
    return;
  }

  if (event.type === "DETAIL_TEMPLATE_CAPTURED") {
    if (!fromBookmarksTab) return;
    await setMeta<BookmarksRequestTemplate>(
      "tweetDetailTemplate",
      event.payload.template,
    );
    console.log("[background] TweetDetail template captured");
    return;
  }

  if (event.type === "PARENT_TWEET_RESULT") {
    // Forward to local API for processing
    await sendToLocalApi("/ingest/parent-result", event.payload);
    console.log(
      `[background] Parent result: ${event.payload.parentId} - ${event.payload.tweet ? "success" : event.payload.error}`,
    );

    const worker = (await getMeta<Phase2WorkerMeta>("phase2Worker")) || null;
    if (worker?.running && worker.currentParentId === event.payload.parentId) {
      await updatePhase2Worker({
        currentParentId: null,
        fetched: worker.fetched + (event.payload.tweet ? 1 : 0),
        failed: worker.failed + (event.payload.tweet ? 0 : 1),
      });
      void phase2WorkerTick();
    }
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
    if (!fromBookmarksTab) return;
    const existingProgress = (await getMeta<ProgressMeta>("progress")) || {
      running: false,
      state: "idle",
      lastCursor: null,
      pages: 0,
      updatedAt: null,
    };

    // Check if this is Phase 1 completing (state changes from running to done)
    const isPhase1Complete =
      existingProgress.state === "running" &&
      event.payload.state === "done" &&
      !event.payload.message?.includes("Phase 2");

    const updated: ProgressMeta = {
      ...existingProgress,
      running:
        event.payload.state === "running" ||
        event.payload.state === "waiting_for_template" ||
        event.payload.state === "phase2_running" ||
        event.payload.state === "phase2_waiting",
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

    // If Phase 1 just completed, check for pending parents and auto-start Phase 2
    if (isPhase1Complete) {
      console.log("[background] Phase 1 complete, will check for pending parents...");
      // Use setTimeout to let the current message processing finish
      setTimeout(() => {
        void checkAndStartPhase2();
      }, 500);
    }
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
          await handlePageEvent(
            message.payload as PageEventMessage,
            _sender?.tab?.url,
          );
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

          // Fetch known bookmark IDs for incremental early stop
          // Matches main program: src/index.ts:492
          let knownBookmarkIds: string[] = [];
          try {
            const res = await fetch(`${API_BASE_URL}/ingest/known-bookmarks`);
            const result = await res.json();
            if (result.ok && result.ids) {
              knownBookmarkIds = result.ids;
              console.log(`[background] Incremental mode: ${knownBookmarkIds.length} known bookmarks`);
            }
          } catch (err) {
            console.warn("[background] Failed to fetch known bookmarks:", err);
          }

          const resume = {
            cursor: progress?.lastCursor ?? null,
            template,
            knownBookmarkIds, // Pass to pageScript for early stop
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
          await stopPhase2Worker("Stopped by user");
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

        if (message?.type === "UI_START_PHASE2") {
          await setMeta<ProgressMeta>("progress", {
            running: true,
            state: "phase2_running",
            message: "Fetching parent tweets (navigation capture)...",
            lastCursor: null,
            pages: 0,
            updatedAt: new Date().toISOString(),
          });

          // If previous attempts marked entries as failed (e.g. 403s), rebuild/requeue from bookmarks.
          try {
            await fetch(`${API_BASE_URL}/ingest/build-parent-queue`, { method: "POST" });
          } catch (err) {
            console.warn("[background] Phase 2: failed to rebuild queue:", err);
          }

          await startPhase2Worker();

          sendResponse({ ok: true });
          return;
        }

        if (message?.type === "UI_BUILD_PARENT_QUEUE") {
          try {
            const res = await fetch(`${API_BASE_URL}/ingest/build-parent-queue`, {
              method: "POST",
            });
            const result = await res.json();
            sendResponse({ ok: true, ...result });
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : "Failed to build queue",
            });
          }
          return;
        }

        if (message?.type === "UI_GET_PARENT_QUEUE_STATS") {
          try {
            const res = await fetch(`${API_BASE_URL}/ingest/parent-queue?limit=0`);
            const result = await res.json();
            sendResponse({ ok: true, stats: result.stats });
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : "Failed to get stats",
            });
          }
          return;
        }

        // Handle GET_PENDING_PARENTS from pageScript (via contentScript)
        if (message?.type === "GET_PENDING_PARENTS") {
          try {
            const limit = message.limit || 10;
            const res = await fetch(`${API_BASE_URL}/ingest/parent-queue?limit=${limit}`);
            const result = await res.json();
            sendResponse({ ok: true, pending: result.pending || [] });
          } catch (err) {
            console.error("[background] Error fetching pending parents:", err);
            sendResponse({ ok: false, pending: [] });
          }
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
