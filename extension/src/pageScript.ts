/**
 * Page Script - Injected into X/Twitter pages to intercept GraphQL responses
 * Uses RequestInterceptor for clean request/response handling
 */

import {
  RequestInterceptor,
  InterceptedResponse,
  buildRequestTemplate,
  type RequestCategory,
} from "./request_interceptor";

// NOTE: This file runs in the page context (MAIN world), so it cannot import
// from ./types or ./constants directly as those use ES modules. We define
// the necessary types and constants inline.

const EXT_SOURCE = "tweetpins-extension";
const PAGE_SCRIPT_FLAG = "__xBookmarkExtensionPageScriptInjectedV2";
const alreadyInjected = Boolean((window as any)[PAGE_SCRIPT_FLAG]);
if (!alreadyInjected) {
  (window as any)[PAGE_SCRIPT_FLAG] = true;
}

// ============================================================================
// Constants (duplicated from constants.ts for MAIN world isolation)
// ============================================================================

const DEFAULT_DELAY_MIN_MS = 2000;
const DEFAULT_DELAY_MAX_MS = 5000;
const DEFAULT_STAGNANT_LIMIT = 4;
const DEFAULT_MAX_TWEETS = 100;

const MAX_ITERATIONS = 10000;
const MAX_PHASE2_ITERATIONS = 5000;
const MAX_SEEN_TWEETS = 100000;

const XHR_TIMEOUT_MS = 30000;
const EARLY_STOP_THRESHOLD = 20;
const ITERATION_LOG_INTERVAL = 100;

const PARENT_FETCH_QUERY_PARAM = "x_bookmark_parent_fetch";
const FALLBACK_TWEET_DETAIL_QUERY_ID = "97JF30KziU00483E_8elBA";
const PARENT_FETCH_TIMEOUT_MS = 30000;

// ============================================================================
// Types (duplicated from types/index.ts for MAIN world isolation)
// ============================================================================

type PageState =
  | "idle"
  | "waiting_for_template"
  | "running"
  | "phase2_waiting"
  | "phase2_running"
  | "stopped"
  | "done"
  | "error";

interface StartOptions {
  delayMinMs?: number;
  delayMaxMs?: number;
  stagnantLimit?: number;
  maxTweets?: number;
}

interface ResumePayload {
  cursor?: string | null;
  template?: BookmarksRequestTemplate | null;
  knownBookmarkIds?: string[];
}

interface Phase2ResumePayload {
  template?: BookmarksRequestTemplate | null;
}

interface ExtensionToPageMessage {
  source: typeof EXT_SOURCE;
  type: "COMMAND";
  payload:
    | { command: "START"; options?: StartOptions; resume?: ResumePayload }
    | { command: "START_PHASE2"; options?: StartOptions; resume?: Phase2ResumePayload }
    | { command: "STOP" };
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

// ============================================================================
// Utilities
// ============================================================================

function postToExtension(message: any): void {
  window.postMessage({ source: EXT_SOURCE, ...message }, "*");
}

function postState(state: PageState, message?: string, cursor?: string | null): void {
  postToExtension({ type: "STATE", payload: { state, message, cursor: cursor ?? null } });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitterDelay(minMs: number, maxMs: number): number {
  if (minMs >= maxMs) return minMs;
  return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

function safeString(value: unknown, fallback: string = ""): string {
  return typeof value === "string" ? value : fallback;
}

function hashStringToHex(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// ============================================================================
// Tweet Parsing
// ============================================================================

function parseViewCount(viewCount: unknown): number | undefined {
  if (typeof viewCount !== "string" || !viewCount) return undefined;
  const str = viewCount.toUpperCase();
  const match = str.match(/^(\d+\.?\d*)(K|M)?$/);
  if (!match) {
    const num = parseInt(viewCount, 10);
    return Number.isNaN(num) ? undefined : num;
  }
  const num = parseFloat(match[1]);
  const suffix = match[2];
  if (suffix === "K") return Math.round(num * 1000);
  if (suffix === "M") return Math.round(num * 1000000);
  return Math.round(num);
}

function computeTweetHash(tweet: TweetRecord): string {
  return hashStringToHex(
    JSON.stringify({
      text: tweet.content.text,
      likeCount: tweet.metadata.likeCount,
      retweetCount: tweet.metadata.retweetCount,
      replyCount: tweet.metadata.replyCount,
    })
  );
}

function parseMedia(legacy: any): TweetRecord["media"] {
  const media: TweetRecord["media"] = [];
  const entities = legacy?.extended_entities?.media || legacy?.entities?.media || [];

  for (const entity of entities) {
    const type = safeString(entity?.type);
    const mediaUrlHttps = safeString(entity?.media_url_https);
    if (!mediaUrlHttps) continue;

    if (type === "photo") {
      media.push({
        type: "photo",
        url: `${mediaUrlHttps}?name=orig`,
        thumbnail: mediaUrlHttps,
      });
    } else if (type === "video" || type === "animated_gif") {
      const variants = Array.isArray(entity?.video_info?.variants)
        ? entity.video_info.variants
        : [];
      const mp4Variants = variants.filter((v: any) => v?.content_type === "video/mp4");
      mp4Variants.sort((a: any, b: any) => (b?.bitrate || 0) - (a?.bitrate || 0));
      const best = mp4Variants[0];
      media.push({
        type: type === "animated_gif" ? "gif" : "video",
        url: safeString(best?.url, mediaUrlHttps),
        thumbnail: mediaUrlHttps,
      });
    }
  }
  return media;
}

function parseTweetResult(result: any): TweetRecord | null {
  if (!result || typeof result !== "object") return null;

  if (result.__typename === "TweetWithVisibilityResults") {
    return parseTweetResult(result.tweet);
  }
  if (result.__typename === "TweetTombstone") {
    return null;
  }

  const restId = safeString(result.rest_id);
  const legacy = result.legacy;
  const core = result.core;
  if (!restId || !legacy || !core) return null;

  const userResult = core?.user_results?.result;
  const username =
    safeString(userResult?.core?.screen_name) ||
    safeString(userResult?.legacy?.screen_name) ||
    "unknown";
  const displayName =
    safeString(userResult?.core?.name) ||
    safeString(userResult?.legacy?.name) ||
    "Unknown";
  const avatarUrlRaw =
    safeString(userResult?.avatar?.image_url) ||
    safeString(userResult?.legacy?.profile_image_url_https);
  const avatarUrl = avatarUrlRaw ? avatarUrlRaw.replace("_normal", "_400x400") : undefined;
  const verified = Boolean(userResult?.is_blue_verified || userResult?.legacy?.verified);

  let quotedTweetId: string | undefined;
  if (legacy?.is_quote_status && result?.quoted_status_result?.result) {
    const quoted = result.quoted_status_result.result;
    if (quoted.__typename === "TweetWithVisibilityResults") {
      quotedTweetId = safeString(quoted?.tweet?.rest_id) || quotedTweetId;
    } else if (quoted.__typename !== "TweetTombstone") {
      quotedTweetId = safeString(quoted?.rest_id) || quotedTweetId;
    }
  }

  const noteText = safeString(result?.note_tweet?.note_tweet_results?.result?.text);
  const text = noteText || safeString(legacy?.full_text) || safeString(legacy?.text);
  const createdAtIso = new Date(safeString(legacy?.created_at) || Date.now()).toISOString();

  const tweet: TweetRecord = {
    id: restId,
    url: `https://x.com/i/status/${restId}`,
    author: { username, displayName, avatarUrl, verified },
    content: { text },
    metadata: {
      createdAt: createdAtIso,
      likeCount: Number(legacy?.favorite_count || 0),
      retweetCount: Number(legacy?.retweet_count || 0),
      replyCount: Number(legacy?.reply_count || 0),
      viewCount: parseViewCount(result?.views?.count || legacy?.view_count),
      bookmarkCount: typeof legacy?.bookmark_count === "number" ? legacy.bookmark_count : undefined,
    },
    media: parseMedia(legacy),
    relationships: {
      isReply: Boolean(legacy?.in_reply_to_status_id_str),
      replyToId: safeString(legacy?.in_reply_to_status_id_str) || undefined,
      replyToUsername: safeString(legacy?.in_reply_to_screen_name) || undefined,
      quotedTweetId,
      conversationId: safeString(legacy?.conversation_id_str) || undefined,
    },
    extractedAt: new Date().toISOString(),
    hash: "",
  };

  tweet.hash = computeTweetHash(tweet);
  return tweet;
}

function extractQuotedTweets(
  result: any,
  visited: Set<string> = new Set(),
  depth: number = 0,
  maxDepth: number = 3
): TweetRecord[] {
  const quotes: TweetRecord[] = [];
  if (depth >= maxDepth) return quotes;

  if (result?.__typename === "TweetWithVisibilityResults") {
    return extractQuotedTweets(result.tweet, visited, depth, maxDepth);
  }
  if (result?.__typename === "TweetTombstone") {
    return quotes;
  }

  const quotedResult = result?.quoted_status_result?.result;
  if (!quotedResult) return quotes;

  let actualResult = quotedResult;
  if (quotedResult.__typename === "TweetWithVisibilityResults") {
    actualResult = quotedResult.tweet;
  }
  if (quotedResult.__typename === "TweetTombstone") {
    return quotes;
  }

  const tweetId = safeString(actualResult?.rest_id);
  if (!tweetId || visited.has(tweetId)) return quotes;
  visited.add(tweetId);

  const quotedTweet = parseTweetResult(actualResult);
  if (quotedTweet) {
    quotes.push(quotedTweet);
    const nestedQuotes = extractQuotedTweets(actualResult, visited, depth + 1, maxDepth);
    quotes.push(...nestedQuotes);
  }

  return quotes;
}

// ============================================================================
// Response Parsing
// ============================================================================

function parseBookmarksResponse(responseJson: any): {
  tweets: TweetRecord[];
  quotedTweets: TweetRecord[];
  cursor: string | null;
  sortIndexByTweetId: Record<string, string>;
  terminated: boolean;
} {
  const tweets: TweetRecord[] = [];
  const quotedTweets: TweetRecord[] = [];
  const sortIndexByTweetId: Record<string, string> = {};
  let cursor: string | null = null;
  let terminated = false;
  const visited = new Set<string>();

  const instructions =
    responseJson?.data?.bookmark_timeline_v2?.timeline?.instructions ||
    responseJson?.data?.bookmark_timeline?.timeline?.instructions ||
    null;

  if (!Array.isArray(instructions)) {
    return { tweets, quotedTweets, cursor, sortIndexByTweetId, terminated };
  }

  for (const instruction of instructions) {
    const type = safeString(instruction?.type);
    if (type === "TimelineTerminateTimeline") {
      terminated = true;
    }

    const entries: any[] = Array.isArray(instruction?.entries)
      ? instruction.entries
      : instruction?.entry
        ? [instruction.entry]
        : [];

    for (const entry of entries) {
      const cursorType = safeString(entry?.content?.cursorType);
      const cursorValue = safeString(entry?.content?.value);
      if (cursorType === "Bottom" && cursorValue) {
        cursor = cursorValue;
        continue;
      }

      const result = entry?.content?.itemContent?.tweet_results?.result;
      const tweet = parseTweetResult(result);
      if (!tweet) continue;

      visited.add(tweet.id);
      tweets.push(tweet);

      const sortIndex = safeString(entry?.sortIndex);
      if (sortIndex) {
        sortIndexByTweetId[tweet.id] = sortIndex;
      }

      const extractedQuotes = extractQuotedTweets(result, visited, 0, 3);
      quotedTweets.push(...extractedQuotes);
    }
  }

  return { tweets, quotedTweets, cursor, sortIndexByTweetId, terminated };
}

function parseTweetDetailResponse(responseJson: any): TweetRecord | null {
  if (responseJson?.data?.tweetResult?.result) {
    const result = responseJson.data.tweetResult.result;
    if (result.__typename === "TweetTombstone") return null;
    return parseTweetResult(result);
  }

  const instructions = responseJson?.data?.threaded_conversation_with_injections_v2?.instructions;
  if (Array.isArray(instructions)) {
    for (const instruction of instructions) {
      const entries = instruction?.entries;
      if (!Array.isArray(entries)) continue;

      for (const entry of entries) {
        if (entry?.entryId?.startsWith("tweet-")) {
          const result = entry?.content?.itemContent?.tweet_results?.result;
          if (result) return parseTweetResult(result);
        }
      }
    }
  }

  return null;
}

// ============================================================================
// Request Building
// ============================================================================

function buildNextRequest(
  template: BookmarksRequestTemplate,
  cursor: string | null,
  useCursor: boolean
): { url: string; init: RequestInit } {
  if (template.method === "GET") {
    const url = new URL(template.url);
    if (useCursor) {
      const variablesRaw = url.searchParams.get("variables") || "{}";
      const variables = JSON.parse(variablesRaw);
      variables.cursor = cursor;
      url.searchParams.set("variables", JSON.stringify(variables));
    }
    return {
      url: url.toString(),
      init: { method: "GET", credentials: "include", headers: template.headers },
    };
  }

  const bodyRaw = template.body || "{}";
  const parsed = JSON.parse(bodyRaw);
  if (useCursor) {
    parsed.variables = parsed.variables || {};
    parsed.variables.cursor = cursor;
  }

  return {
    url: template.url,
    init: {
      method: "POST",
      credentials: "include",
      headers: template.headers,
      body: JSON.stringify(parsed),
    },
  };
}

function deriveTweetDetailTemplate(
  bookmarksTemplate: BookmarksRequestTemplate
): BookmarksRequestTemplate | null {
  try {
    const bookmarksUrl = new URL(bookmarksTemplate.url);
    const pathParts = bookmarksUrl.pathname.split("/");
    const graphqlIndex = pathParts.findIndex((p) => p === "graphql");
    if (graphqlIndex === -1 || graphqlIndex + 2 >= pathParts.length) return null;

    const basePath = pathParts.slice(0, graphqlIndex + 1).join("/");
    const tweetDetailPath = `${basePath}/${FALLBACK_TWEET_DETAIL_QUERY_ID}/TweetDetail`;

    const tweetDetailVariables = {
      focalTweetId: "TWEET_ID_PLACEHOLDER",
      with_rux_injections: false,
      rankingMode: "Relevance",
      includePromotedContent: true,
      withCommunity: true,
      withQuickPromoteEligibilityTweetFields: true,
      withBirdwatchNotes: true,
      withVoice: true,
    };

    const tweetDetailFeatures = {
      rweb_video_screen_enabled: false,
      profile_label_improvements_pcf_label_in_post_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: true,
      responsive_web_enhance_cards_enabled: false,
    };

    const fieldToggles = {
      withArticleRichContentState: true,
      withArticlePlainText: false,
      withGrokAnalyze: false,
      withDisallowedReplyControls: false,
    };

    const tweetDetailUrl = new URL(bookmarksUrl.origin + tweetDetailPath);
    tweetDetailUrl.searchParams.set("variables", JSON.stringify(tweetDetailVariables));
    tweetDetailUrl.searchParams.set("features", JSON.stringify(tweetDetailFeatures));
    tweetDetailUrl.searchParams.set("fieldToggles", JSON.stringify(fieldToggles));

    return {
      method: "GET",
      url: tweetDetailUrl.toString(),
      headers: { ...bookmarksTemplate.headers },
    };
  } catch {
    return null;
  }
}

function buildTweetDetailRequest(
  template: BookmarksRequestTemplate,
  tweetId: string
): { url: string; init: RequestInit } {
  if (template.method === "GET") {
    const url = new URL(template.url);
    const variablesRaw = url.searchParams.get("variables") || "{}";
    const variables = JSON.parse(variablesRaw);
    variables.focalTweetId = tweetId;
    variables.tweetId = tweetId;
    delete variables.cursor;
    delete variables.count;
    url.searchParams.set("variables", JSON.stringify(variables));
    return {
      url: url.toString(),
      init: { method: "GET", credentials: "include", headers: template.headers },
    };
  }

  const bodyRaw = template.body || "{}";
  const parsed = JSON.parse(bodyRaw);
  parsed.variables = parsed.variables || {};
  parsed.variables.focalTweetId = tweetId;
  parsed.variables.tweetId = tweetId;
  delete parsed.variables.cursor;
  delete parsed.variables.count;

  return {
    url: template.url,
    init: {
      method: "POST",
      credentials: "include",
      headers: template.headers,
      body: JSON.stringify(parsed),
    },
  };
}

// ============================================================================
// XHR Request (for making requests that X expects)
// ============================================================================

interface XHRResponse {
  status: number;
  statusText: string;
  text: string;
  headers: Record<string, string>;
}

function xhrRequest(url: string, method: string, headers: Record<string, string>): Promise<XHRResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.withCredentials = true;
    xhr.timeout = XHR_TIMEOUT_MS;

    for (const [key, value] of Object.entries(headers)) {
      try {
        xhr.setRequestHeader(key, value);
      } catch (e) {
        console.warn(`[tweetpins] Failed to set header ${key}:`, e);
      }
    }

    xhr.onload = () => {
      const responseHeaders: Record<string, string> = {};
      const headerStr = xhr.getAllResponseHeaders();
      if (headerStr) {
        for (const pair of headerStr.trim().split("\r\n")) {
          const idx = pair.indexOf(": ");
          if (idx > 0) {
            responseHeaders[pair.substring(0, idx).toLowerCase()] = pair.substring(idx + 2);
          }
        }
      }
      resolve({ status: xhr.status, statusText: xhr.statusText, text: xhr.responseText, headers: responseHeaders });
    };

    xhr.onerror = () => reject(new Error("XHR network error"));
    xhr.ontimeout = () => reject(new Error("XHR timeout"));
    xhr.send();
  });
}

// ============================================================================
// State
// ============================================================================

let bookmarksTemplate: BookmarksRequestTemplate | null = null;
let tweetDetailTemplate: BookmarksRequestTemplate | null = null;
let running = false;
let stopRequested = false;
let resumeCursor: string | null = null;

let options: Required<StartOptions> = {
  delayMinMs: DEFAULT_DELAY_MIN_MS,
  delayMaxMs: DEFAULT_DELAY_MAX_MS,
  stagnantLimit: DEFAULT_STAGNANT_LIMIT,
  maxTweets: DEFAULT_MAX_TWEETS,
};

const seenTweetIds = new Set<string>();
const attemptedCursors = new Set<string>();
let requestCount = 0;

// Incremental early stop
let consecutiveKnownCount = 0;
let knownBookmarkIds: Set<string> = new Set();

// Parent fetch mode
const parentFetchTargetId = getParentFetchTargetId();
let parentFetchCompleted = false;
let parentFetchTimeoutId: number | null = null;

function getParentFetchTargetId(): string | null {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(PARENT_FETCH_QUERY_PARAM) !== "1") return null;
    const segments = url.pathname.split("/").filter(Boolean);
    const statusIdx = segments.findIndex((seg) => seg === "status");
    if (statusIdx === -1) return null;
    const candidate = segments[statusIdx + 1];
    return candidate && /^\d+$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function completeParentFetch(tweet: TweetRecord | null, error?: string): void {
  if (!parentFetchTargetId || parentFetchCompleted) return;
  parentFetchCompleted = true;

  if (parentFetchTimeoutId !== null) {
    clearTimeout(parentFetchTimeoutId);
    parentFetchTimeoutId = null;
  }

  postToExtension({
    type: "PARENT_TWEET_RESULT",
    payload: { parentId: parentFetchTargetId, tweet, error },
  });
}

// ============================================================================
// Main Loops
// ============================================================================

async function runBookmarksLoop(): Promise<void> {
  running = true;
  stopRequested = false;
  requestCount = 0;
  consecutiveKnownCount = 0;

  let cursor: string | null = resumeCursor;
  let stagnantCount = 0;
  let lastCursor: string | null = null;
  let hasRequestedInitial = false;
  let finalState: PageState = "stopped";
  let finalMessage = "Stopped";
  let iterations = 0;

  postState(bookmarksTemplate ? "running" : "waiting_for_template", undefined, cursor);

  while (!stopRequested) {
    iterations++;

    // Safety limit check
    if (iterations > MAX_ITERATIONS) {
      finalState = "error";
      finalMessage = `Safety limit: exceeded ${MAX_ITERATIONS} iterations`;
      console.error(`[tweetpins] ${finalMessage}`);
      break;
    }

    // Periodic progress logging
    if (iterations % ITERATION_LOG_INTERVAL === 0) {
      console.log(`[tweetpins] Phase 1: iteration ${iterations}, ${seenTweetIds.size} tweets`);
    }

    // Memory safety for seen tweets
    if (seenTweetIds.size > MAX_SEEN_TWEETS) {
      finalState = "error";
      finalMessage = `Memory limit: exceeded ${MAX_SEEN_TWEETS} seen tweets`;
      console.error(`[tweetpins] ${finalMessage}`);
      break;
    }

    if (!bookmarksTemplate) {
      postState("waiting_for_template", "Waiting for initial Bookmarks request...", cursor);
      await sleep(500);
      continue;
    }

    const useCursor = cursor !== null || hasRequestedInitial;
    const cursorKey = cursor || "(null)";
    if (useCursor && attemptedCursors.has(cursorKey)) {
      finalState = "done";
      finalMessage = `Cursor repeated: ${cursorKey}`;
      break;
    }
    if (useCursor) attemptedCursors.add(cursorKey);

    const { url, init } = buildNextRequest(bookmarksTemplate, cursor, useCursor);
    hasRequestedInitial = true;
    requestCount += 1;

    const delay = jitterDelay(options.delayMinMs, options.delayMaxMs);
    await sleep(delay);

    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (err) {
      finalState = "error";
      finalMessage = `Fetch failed: ${err instanceof Error ? err.message : String(err)}`;
      break;
    }

    const contentType = safeString(res.headers.get("content-type"));
    if (!contentType.includes("application/json")) {
      finalState = "error";
      finalMessage = `Non-JSON response (${res.status})`;
      break;
    }

    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      finalState = "error";
      finalMessage = `JSON parse error (${res.status})`;
      break;
    }

    const parsed = parseBookmarksResponse(json);
    const newTweetIds = parsed.tweets.reduce((acc, t) => {
      if (!seenTweetIds.has(t.id)) {
        seenTweetIds.add(t.id);
        return acc + 1;
      }
      return acc;
    }, 0);

    // Incremental early stop check
    if (knownBookmarkIds.size > 0) {
      for (const tweet of parsed.tweets) {
        if (knownBookmarkIds.has(tweet.id)) {
          consecutiveKnownCount++;
        } else {
          consecutiveKnownCount = 0;
        }
      }

      if (consecutiveKnownCount >= EARLY_STOP_THRESHOLD) {
        postToExtension({
          type: "BOOKMARKS_PAGE",
          payload: {
            cursor: parsed.cursor,
            terminated: true,
            tweets: parsed.tweets,
            quotedTweets: parsed.quotedTweets,
            sortIndexByTweetId: parsed.sortIndexByTweetId,
            stats: { newTweetIds, newQuotedTweetIds: parsed.quotedTweets.length, totalSeenTweetIds: seenTweetIds.size, requestCount },
          },
        });
        finalState = "done";
        finalMessage = `Incremental: reached known bookmarks region (${consecutiveKnownCount} consecutive)`;
        break;
      }
    }

    postToExtension({
      type: "BOOKMARKS_PAGE",
      payload: {
        cursor: parsed.cursor,
        terminated: parsed.terminated,
        tweets: parsed.tweets,
        quotedTweets: parsed.quotedTweets,
        sortIndexByTweetId: parsed.sortIndexByTweetId,
        stats: { newTweetIds, newQuotedTweetIds: parsed.quotedTweets.length, totalSeenTweetIds: seenTweetIds.size, requestCount },
      },
    });

    if (parsed.terminated) {
      finalState = "done";
      finalMessage = "Terminate instruction received";
      break;
    }

    if (!parsed.cursor) {
      stagnantCount += 1;
    } else if (lastCursor && parsed.cursor === lastCursor && newTweetIds === 0) {
      stagnantCount += 1;
    } else {
      stagnantCount = 0;
    }

    lastCursor = parsed.cursor;
    cursor = parsed.cursor;
    resumeCursor = cursor;

    postState("running", `Fetched page ${requestCount} (new: ${newTweetIds})`, cursor);

    if (stagnantCount >= options.stagnantLimit) {
      finalState = "done";
      finalMessage = `Stagnant cursor/no new data for ${stagnantCount} rounds`;
      break;
    }

    if (options.maxTweets > 0 && seenTweetIds.size >= options.maxTweets) {
      finalState = "done";
      finalMessage = `Reached maxTweets limit (${options.maxTweets})`;
      break;
    }
  }

  running = false;
  if (stopRequested) {
    finalState = "stopped";
    finalMessage = "Stopped by user";
  }
  stopRequested = false;
  postState(finalState, finalMessage, resumeCursor);
}

async function fetchPendingParentsViaBackground(limit: number = 10): Promise<Array<{ parentId: string; childTweetIds: string[] }>> {
  return new Promise((resolve) => {
    const requestId = `parent_queue_${Date.now()}_${Math.random()}`;

    const handler = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.data?.source !== EXT_SOURCE) return;
      if (event.data?.type !== "PARENT_QUEUE_RESPONSE") return;
      if (event.data?.requestId !== requestId) return;

      window.removeEventListener("message", handler);
      resolve(event.data.pending || []);
    };

    window.addEventListener("message", handler);
    postToExtension({ type: "GET_PENDING_PARENTS", requestId, limit });

    setTimeout(() => {
      window.removeEventListener("message", handler);
      resolve([]);
    }, 10000);
  });
}

async function runParentTweetsLoop(): Promise<void> {
  running = true;
  stopRequested = false;

  let finalState: PageState = "done";
  let finalMessage = "Phase 2 complete";
  let fetchedCount = 0;
  let failedCount = 0;
  let iterations = 0;

  let activeTemplate = tweetDetailTemplate;
  if (!activeTemplate && bookmarksTemplate) {
    activeTemplate = deriveTweetDetailTemplate(bookmarksTemplate);
    if (activeTemplate) {
      tweetDetailTemplate = activeTemplate;
      postToExtension({ type: "DETAIL_TEMPLATE_CAPTURED", payload: { template: activeTemplate } });
    }
  }

  if (!activeTemplate) {
    postState("phase2_waiting", "Waiting for TweetDetail template...", null);
    const maxWait = 60000;
    const start = Date.now();
    while (!tweetDetailTemplate && Date.now() - start < maxWait && !stopRequested) {
      await sleep(500);
    }
    activeTemplate = tweetDetailTemplate;
    if (!activeTemplate) {
      running = false;
      postState("error", "TweetDetail template not captured", null);
      return;
    }
  }

  postState("phase2_running", "Fetching parent tweets...", null);

  while (!stopRequested) {
    iterations++;

    // Safety limit check
    if (iterations > MAX_PHASE2_ITERATIONS) {
      finalState = "error";
      finalMessage = `Safety limit: exceeded ${MAX_PHASE2_ITERATIONS} iterations`;
      console.error(`[tweetpins] Phase 2: ${finalMessage}`);
      break;
    }

    // Periodic progress logging
    if (iterations % ITERATION_LOG_INTERVAL === 0) {
      console.log(`[tweetpins] Phase 2: iteration ${iterations}, fetched ${fetchedCount}, failed ${failedCount}`);
    }

    const pending = await fetchPendingParentsViaBackground(5);
    if (pending.length === 0) {
      finalState = "done";
      finalMessage = `Phase 2 complete: ${fetchedCount} fetched, ${failedCount} failed`;
      break;
    }

    for (const entry of pending) {
      if (stopRequested) break;

      const { parentId } = entry;
      try {
        const { url, init } = buildTweetDetailRequest(activeTemplate!, parentId);
        await sleep(jitterDelay(options.delayMinMs, options.delayMaxMs));

        const headers = init.headers as Record<string, string>;
        const res = await xhrRequest(url, init.method || "GET", headers);

        if (res.status < 200 || res.status >= 300) {
          postToExtension({
            type: "PARENT_TWEET_RESULT",
            payload: { parentId, tweet: null, error: `HTTP ${res.status}` },
          });
          failedCount++;
          continue;
        }

        const contentType = res.headers["content-type"] || "";
        if (!contentType.includes("application/json")) {
          postToExtension({
            type: "PARENT_TWEET_RESULT",
            payload: { parentId, tweet: null, error: `Non-JSON response` },
          });
          failedCount++;
          continue;
        }

        let json: any;
        try {
          json = JSON.parse(res.text);
        } catch {
          postToExtension({
            type: "PARENT_TWEET_RESULT",
            payload: { parentId, tweet: null, error: "JSON parse error" },
          });
          failedCount++;
          continue;
        }

        const tweet = parseTweetDetailResponse(json);
        if (tweet) fetchedCount++;
        else failedCount++;

        postToExtension({
          type: "PARENT_TWEET_RESULT",
          payload: { parentId, tweet, error: tweet ? undefined : "Tweet unavailable" },
        });

        postState("phase2_running", `Fetching parents... (${fetchedCount}/${failedCount})`, null);
      } catch (err) {
        postToExtension({
          type: "PARENT_TWEET_RESULT",
          payload: { parentId, tweet: null, error: err instanceof Error ? err.message : "Unknown error" },
        });
        failedCount++;
      }
    }
  }

  running = false;
  if (stopRequested) {
    finalState = "stopped";
    finalMessage = `Phase 2 stopped: ${fetchedCount} fetched, ${failedCount} failed`;
  }
  stopRequested = false;
  postState(finalState, finalMessage, null);
}

// ============================================================================
// Interceptor Response Handler
// ============================================================================

function handleInterceptedResponse(response: InterceptedResponse): void {
  const { category, request } = response;

  // Capture templates on first intercept
  if (category === "bookmarks" && !bookmarksTemplate) {
    bookmarksTemplate = buildRequestTemplate(request);
    postToExtension({ type: "TEMPLATE_CAPTURED", payload: { template: bookmarksTemplate } });
    console.log("[tweetpins] Bookmarks template captured");
  }

  if (category === "tweetDetail" && !tweetDetailTemplate) {
    tweetDetailTemplate = buildRequestTemplate(request);
    postToExtension({ type: "DETAIL_TEMPLATE_CAPTURED", payload: { template: tweetDetailTemplate } });
    console.log("[tweetpins] TweetDetail template captured");
  }

  // Handle parent fetch mode
  if (category === "tweetDetail" && parentFetchTargetId && !parentFetchCompleted) {
    const url = response.url;
    const body = request.body;
    if (url.includes(parentFetchTargetId) || (body && body.includes(parentFetchTargetId))) {
      try {
        if (response.status < 200 || response.status >= 300) {
          completeParentFetch(null, `HTTP ${response.status}`);
          return;
        }
        const json = JSON.parse(response.text);
        const tweet = parseTweetDetailResponse(json);
        completeParentFetch(tweet, tweet ? undefined : "Tweet unavailable");
      } catch (err) {
        completeParentFetch(null, err instanceof Error ? err.message : "Parse error");
      }
    }
  }
}

// ============================================================================
// Command Handler
// ============================================================================

function isExtensionCommand(data: unknown): data is ExtensionToPageMessage {
  if (!data || typeof data !== "object") return false;
  const { source, type } = data as { source?: unknown; type?: unknown };
  return source === EXT_SOURCE && type === "COMMAND";
}

function handleCommand(payload: ExtensionToPageMessage["payload"]): void {
  if (payload.command === "STOP") {
    stopRequested = true;
    postState("stopped", "Stop requested", resumeCursor);
    return;
  }

  if (payload.command === "START") {
    if (running) return;
    attemptedCursors.clear();

    const nextOptions = payload.options || {};
    options = {
      delayMinMs: typeof nextOptions.delayMinMs === "number" ? nextOptions.delayMinMs : options.delayMinMs,
      delayMaxMs: typeof nextOptions.delayMaxMs === "number" ? nextOptions.delayMaxMs : options.delayMaxMs,
      stagnantLimit: typeof nextOptions.stagnantLimit === "number" ? nextOptions.stagnantLimit : options.stagnantLimit,
      maxTweets: typeof nextOptions.maxTweets === "number" ? nextOptions.maxTweets : options.maxTweets,
    };

    const resume = payload.resume;
    if (resume?.template) bookmarksTemplate = resume.template;
    if (typeof resume?.cursor !== "undefined") resumeCursor = resume.cursor || null;
    if (resume?.knownBookmarkIds && Array.isArray(resume.knownBookmarkIds)) {
      knownBookmarkIds = new Set(resume.knownBookmarkIds);
    } else {
      knownBookmarkIds.clear();
    }

    void runBookmarksLoop();
    return;
  }

  if (payload.command === "START_PHASE2") {
    if (running) return;

    const nextOptions = payload.options || {};
    options = {
      delayMinMs: typeof nextOptions.delayMinMs === "number" ? nextOptions.delayMinMs : options.delayMinMs,
      delayMaxMs: typeof nextOptions.delayMaxMs === "number" ? nextOptions.delayMaxMs : options.delayMaxMs,
      stagnantLimit: typeof nextOptions.stagnantLimit === "number" ? nextOptions.stagnantLimit : options.stagnantLimit,
      maxTweets: typeof nextOptions.maxTweets === "number" ? nextOptions.maxTweets : options.maxTweets,
    };

    const resume = payload.resume;
    if (resume?.template) tweetDetailTemplate = resume.template;

    void runParentTweetsLoop();
  }
}

// ============================================================================
// Initialization
// ============================================================================

if (!alreadyInjected) {
  // Setup command listener
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window) return;
    if (!isExtensionCommand(event.data)) return;
    handleCommand(event.data.payload);
  });

  // Enable request interceptor
  const interceptor = new RequestInterceptor();
  interceptor.enable(handleInterceptedResponse);

  postState("idle", "Injected", null);

  // Parent fetch timeout
  if (parentFetchTargetId) {
    parentFetchTimeoutId = window.setTimeout(() => {
      completeParentFetch(null, "Timed out waiting for TweetDetail response");
    }, PARENT_FETCH_TIMEOUT_MS);
  }

  console.log("[tweetpins] Page script initialized with RequestInterceptor");
}
