const EXT_SOURCE = "x-bookmark-extension";
const PAGE_SCRIPT_FLAG = "__xBookmarkExtensionPageScriptInjectedV1";
const alreadyInjected = Boolean((window as any)[PAGE_SCRIPT_FLAG]);
if (!alreadyInjected) {
  (window as any)[PAGE_SCRIPT_FLAG] = true;
}

const PARENT_FETCH_QUERY_PARAM = "x_bookmark_parent_fetch";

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
  maxTweets?: number; // 0 = unlimited
}

interface ResumePayload {
  cursor?: string | null;
  template?: BookmarksRequestTemplate | null;
  knownBookmarkIds?: string[]; // For incremental early stop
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

function postToExtension(message: any): void {
  window.postMessage({ source: EXT_SOURCE, ...message }, "*");
}

function postState(
  state: PageState,
  message?: string,
  cursor?: string | null,
): void {
  postToExtension({
    type: "STATE",
    payload: { state, message, cursor: cursor ?? null },
  });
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

function extractTweetIdFromPathname(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const statusIdx = segments.findIndex((seg) => seg === "status");
  if (statusIdx === -1) return null;

  const candidate = segments[statusIdx + 1];
  if (!candidate || !/^\d+$/.test(candidate)) return null;
  return candidate;
}

function getParentFetchTargetIdFromUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.searchParams.get(PARENT_FETCH_QUERY_PARAM) !== "1") return null;
    return extractTweetIdFromPathname(url.pathname);
  } catch {
    return null;
  }
}

const parentFetchTargetId = getParentFetchTargetIdFromUrl(window.location.href);
let parentFetchCompleted = false;
let parentFetchTimeoutId: number | null = null;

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

function requestLooksForTweetId(
  url: string,
  bodyText: string | undefined,
  tweetId: string,
): boolean {
  if (url.includes(tweetId)) return true;
  if (bodyText && bodyText.includes(tweetId)) return true;
  return false;
}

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

function hashStringToHex(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function computeTweetHash(tweet: TweetRecord): string {
  return hashStringToHex(
    JSON.stringify({
      text: tweet.content.text,
      likeCount: tweet.metadata.likeCount,
      retweetCount: tweet.metadata.retweetCount,
      replyCount: tweet.metadata.replyCount,
    }),
  );
}

function parseMedia(legacy: any): TweetRecord["media"] {
  const media: TweetRecord["media"] = [];
  const entities =
    legacy?.extended_entities?.media || legacy?.entities?.media || [];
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
      continue;
    }

    if (type === "video" || type === "animated_gif") {
      const variants = Array.isArray(entity?.video_info?.variants)
        ? entity.video_info.variants
        : [];
      const mp4Variants = variants.filter(
        (v: any) => v?.content_type === "video/mp4",
      );
      mp4Variants.sort(
        (a: any, b: any) => (b?.bitrate || 0) - (a?.bitrate || 0),
      );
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
  const avatarUrl = avatarUrlRaw
    ? avatarUrlRaw.replace("_normal", "_400x400")
    : undefined;
  const verified = Boolean(
    userResult?.is_blue_verified || userResult?.legacy?.verified,
  );

  let quotedTweetId: string | undefined;
  if (legacy?.is_quote_status && result?.quoted_status_result?.result) {
    const quoted = result.quoted_status_result.result;
    if (quoted.__typename === "TweetWithVisibilityResults") {
      quotedTweetId = safeString(quoted?.tweet?.rest_id) || quotedTweetId;
    } else if (quoted.__typename !== "TweetTombstone") {
      quotedTweetId = safeString(quoted?.rest_id) || quotedTweetId;
    }
  }

  const noteText = safeString(
    result?.note_tweet?.note_tweet_results?.result?.text,
  );
  const text =
    noteText || safeString(legacy?.full_text) || safeString(legacy?.text);

  const createdAtIso = new Date(
    safeString(legacy?.created_at) || Date.now(),
  ).toISOString();

  const tweet: TweetRecord = {
    id: restId,
    url: `https://x.com/i/status/${restId}`,
    author: {
      username,
      displayName,
      avatarUrl,
      verified,
    },
    content: { text },
    metadata: {
      createdAt: createdAtIso,
      likeCount: Number(legacy?.favorite_count || 0),
      retweetCount: Number(legacy?.retweet_count || 0),
      replyCount: Number(legacy?.reply_count || 0),
      viewCount: parseViewCount(result?.views?.count || legacy?.view_count),
      bookmarkCount:
        typeof legacy?.bookmark_count === "number"
          ? legacy.bookmark_count
          : undefined,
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

/**
 * Recursively extract quoted tweets from a tweet result.
 * Matches main program logic: src/parsers/graphqlParser.ts:334-383
 * @param result - The tweet result object
 * @param visited - Set of already visited tweet IDs to prevent cycles
 * @param depth - Current recursion depth
 * @param maxDepth - Maximum recursion depth (default 3)
 */
function extractQuotedTweets(
  result: any,
  visited: Set<string> = new Set(),
  depth: number = 0,
  maxDepth: number = 3,
): TweetRecord[] {
  const quotes: TweetRecord[] = [];

  // Stop at max depth
  if (depth >= maxDepth) return quotes;

  // Unwrap visibility wrapper at the top-level (matches main parser behavior)
  if (result?.__typename === "TweetWithVisibilityResults") {
    return extractQuotedTweets(result.tweet, visited, depth, maxDepth);
  }
  if (result?.__typename === "TweetTombstone") {
    return quotes;
  }

  const quotedResult = result?.quoted_status_result?.result;
  if (!quotedResult) return quotes;

  // Handle wrapped types
  let actualResult = quotedResult;
  if (quotedResult.__typename === "TweetWithVisibilityResults") {
    actualResult = quotedResult.tweet;
  }
  if (quotedResult.__typename === "TweetTombstone") {
    return quotes;
  }

  // Check for valid tweet and prevent cycles
  const tweetId = safeString(actualResult?.rest_id);
  if (!tweetId || visited.has(tweetId)) return quotes;
  visited.add(tweetId);

  // Parse the quoted tweet
  const quotedTweet = parseTweetResult(actualResult);
  if (quotedTweet) {
    quotes.push(quotedTweet);

    // Recursively extract nested quotes
    const nestedQuotes = extractQuotedTweets(actualResult, visited, depth + 1, maxDepth);
    quotes.push(...nestedQuotes);
  }

  return quotes;
}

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

  // Global visited set for quote chain deduplication
  // Matches main program: src/parsers/graphqlParser.ts:399-404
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

      // Mark main tweet as visited to prevent duplicate extraction
      visited.add(tweet.id);

      tweets.push(tweet);
      const sortIndex = safeString(entry?.sortIndex);
      if (sortIndex) {
        sortIndexByTweetId[tweet.id] = sortIndex;
      }

      // Extract embedded quoted tweets recursively (maxDepth=3)
      // Matches main program: src/parsers/graphqlParser.ts:421-426
      const extractedQuotes = extractQuotedTweets(result, visited, 0, 3);
      quotedTweets.push(...extractedQuotes);
    }
  }

  return { tweets, quotedTweets, cursor, sortIndexByTweetId, terminated };
}

function parseTweetDetailResponse(responseJson: any): TweetRecord | null {
  // Try direct tweetResult path first
  if (responseJson?.data?.tweetResult?.result) {
    const result = responseJson.data.tweetResult.result;
    if (result.__typename === "TweetTombstone") {
      return null;
    }
    return parseTweetResult(result);
  }

  // Try threaded_conversation path
  const instructions =
    responseJson?.data?.threaded_conversation_with_injections_v2?.instructions;
  if (Array.isArray(instructions)) {
    for (const instruction of instructions) {
      const entries = instruction?.entries;
      if (!Array.isArray(entries)) continue;

      for (const entry of entries) {
        // Look for the main tweet (entry ID starts with "tweet-")
        if (entry?.entryId?.startsWith("tweet-")) {
          const result = entry?.content?.itemContent?.tweet_results?.result;
          if (result) {
            return parseTweetResult(result);
          }
        }
      }
    }
  }

  return null;
}

function isBookmarksGraphqlUrl(url: string): boolean {
  if (!url.includes("/i/api/graphql/")) return false;
  return url.includes("Bookmarks");
}

function isTweetDetailGraphqlUrl(url: string): boolean {
  if (!url.includes("/i/api/graphql/")) return false;
  return url.includes("TweetDetail");
}

async function maybeCaptureParentFromFetch(
  request: Request,
  response: Response,
  bodyText: string | undefined,
): Promise<void> {
  if (!parentFetchTargetId || parentFetchCompleted) return;
  if (!requestLooksForTweetId(request.url, bodyText, parentFetchTargetId)) return;

  try {
    if (!response.ok) {
      completeParentFetch(null, `HTTP ${response.status}`);
      return;
    }

    const contentType = safeString(response.headers.get("content-type"));
    if (!contentType.includes("application/json")) {
      completeParentFetch(null, `Non-JSON response (${response.status})`);
      return;
    }

    const text = await response.clone().text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      completeParentFetch(null, `JSON parse error (${response.status})`);
      return;
    }

    const tweet = parseTweetDetailResponse(json);
    completeParentFetch(tweet, tweet ? undefined : "Tweet unavailable or deleted");
  } catch (err) {
    completeParentFetch(
      null,
      err instanceof Error ? err.message : "Failed to capture TweetDetail response",
    );
  }
}

function sanitizeHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === "authorization" || k === "content-type" || k.startsWith("x-")) {
      out[k] = value;
    }
  });
  return out;
}

function buildTemplateFromRequest(
  request: Request,
  bodyText?: string,
): BookmarksRequestTemplate {
  const method = request.method.toUpperCase() === "POST" ? "POST" : "GET";
  const template: BookmarksRequestTemplate = {
    method,
    url: request.url,
    headers: sanitizeHeaders(request.headers),
  };
  if (method === "POST" && bodyText) {
    template.body = bodyText;
    if (!template.headers["content-type"]) {
      template.headers["content-type"] = "application/json";
    }
  }
  return template;
}

function buildNextRequest(
  template: BookmarksRequestTemplate,
  cursor: string | null,
  useCursor: boolean,
): {
  url: string;
  init: RequestInit;
} {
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
      init: {
        method: "GET",
        credentials: "include",
        headers: template.headers,
      },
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

function buildTweetDetailRequest(
  template: BookmarksRequestTemplate,
  tweetId: string,
): {
  url: string;
  init: RequestInit;
} {
  console.log("[x-bookmark] buildTweetDetailRequest using headers:", Object.keys(template.headers), template.headers);
  if (template.method === "GET") {
    const url = new URL(template.url);
    const variablesRaw = url.searchParams.get("variables") || "{}";
    const variables = JSON.parse(variablesRaw);
    // Handle both tweetId and focalTweetId (TweetDetail uses focalTweetId)
    variables.focalTweetId = tweetId;
    variables.tweetId = tweetId;
    // Remove any cursor/count that might be in the template
    delete variables.cursor;
    delete variables.count;
    url.searchParams.set("variables", JSON.stringify(variables));
    return {
      url: url.toString(),
      init: {
        method: "GET",
        credentials: "include",
        headers: template.headers,
      },
    };
  }

  // POST request
  const bodyRaw = template.body || "{}";
  const parsed = JSON.parse(bodyRaw);
  parsed.variables = parsed.variables || {};
  // Handle both tweetId and focalTweetId (TweetDetail uses focalTweetId)
  parsed.variables.focalTweetId = tweetId;
  parsed.variables.tweetId = tweetId;
  // Remove any cursor/count that might be in the template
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

let bookmarksTemplate: BookmarksRequestTemplate | null = null;
let tweetDetailTemplate: BookmarksRequestTemplate | null = null;
let running = false;
let stopRequested = false;

// Known TweetDetail query ID - this may need updating if X changes their API
// Format: /i/api/graphql/{queryId}/TweetDetail
// Updated: 2025-12-31
const FALLBACK_TWEET_DETAIL_QUERY_ID = "97JF30KziU00483E_8elBA";

/**
 * Try to derive a TweetDetail template from Bookmarks template
 * Uses the same auth headers but with a different query endpoint
 */
function deriveTweetDetailTemplate(
  bookmarksTemplate: BookmarksRequestTemplate,
): BookmarksRequestTemplate | null {
  try {
    // Extract the base URL pattern from Bookmarks
    // Bookmarks URL: https://x.com/i/api/graphql/{queryId}/Bookmarks
    const bookmarksUrl = new URL(bookmarksTemplate.url);
    const pathParts = bookmarksUrl.pathname.split("/");

    // Find the graphql endpoint pattern
    const graphqlIndex = pathParts.findIndex((p) => p === "graphql");
    if (graphqlIndex === -1 || graphqlIndex + 2 >= pathParts.length) {
      console.log("[x-bookmark] Cannot derive TweetDetail: unexpected URL pattern");
      return null;
    }

    // Build TweetDetail URL with fallback query ID
    const basePath = pathParts.slice(0, graphqlIndex + 1).join("/");
    const tweetDetailPath = `${basePath}/${FALLBACK_TWEET_DETAIL_QUERY_ID}/TweetDetail`;

    // Build variables for TweetDetail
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

    // Build features (TweetDetail features - updated 2025-12-31)
    const tweetDetailFeatures = {
      rweb_video_screen_enabled: false,
      profile_label_improvements_pcf_label_in_post_enabled: true,
      responsive_web_profile_redirect_enabled: false,
      rweb_tipjar_consumption_enabled: true,
      verified_phone_label_enabled: false,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      premium_content_api_read_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      responsive_web_grok_analyze_button_fetch_trends_enabled: false,
      responsive_web_grok_analyze_post_followups_enabled: true,
      responsive_web_jetfuel_frame: true,
      responsive_web_grok_share_attachment_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      tweet_awards_web_tipping_enabled: false,
      responsive_web_grok_show_grok_translated_post: false,
      responsive_web_grok_analysis_button_from_backend: true,
      creator_subscriptions_quote_tweet_preview_enabled: false,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: true,
      responsive_web_grok_image_annotation_enabled: true,
      responsive_web_grok_imagine_annotation_enabled: true,
      responsive_web_grok_community_note_auto_translation_is_enabled: false,
      responsive_web_enhance_cards_enabled: false,
    };

    // Build fieldToggles (required for TweetDetail)
    const fieldToggles = {
      withArticleRichContentState: true,
      withArticlePlainText: false,
      withGrokAnalyze: false,
      withDisallowedReplyControls: false,
    };

    // Build the full URL
    const tweetDetailUrl = new URL(bookmarksUrl.origin + tweetDetailPath);
    tweetDetailUrl.searchParams.set("variables", JSON.stringify(tweetDetailVariables));
    tweetDetailUrl.searchParams.set("features", JSON.stringify(tweetDetailFeatures));
    tweetDetailUrl.searchParams.set("fieldToggles", JSON.stringify(fieldToggles));

    // Copy all headers from the captured template
    // X may require specific headers like x-client-transaction-id
    const allHeaders: Record<string, string> = { ...bookmarksTemplate.headers };

    const derivedTemplate: BookmarksRequestTemplate = {
      method: "GET",
      url: tweetDetailUrl.toString(),
      headers: allHeaders,
    };

    console.log("[x-bookmark] Derived TweetDetail template with headers:", Object.keys(allHeaders));
    return derivedTemplate;
  } catch (err) {
    console.error("[x-bookmark] Failed to derive TweetDetail template:", err);
    return null;
  }
}

// XHR-based request function (X uses XHR, not fetch, for GraphQL requests)
// This may help avoid 403 errors that occur with fetch()
interface XHRResponse {
  status: number;
  statusText: string;
  text: string;
  headers: Record<string, string>;
}

function xhrRequest(
  url: string,
  method: string,
  headers: Record<string, string>,
): Promise<XHRResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.withCredentials = true;

    // Set headers
    for (const [key, value] of Object.entries(headers)) {
      try {
        xhr.setRequestHeader(key, value);
      } catch (e) {
        console.warn(`[x-bookmark] Failed to set header ${key}:`, e);
      }
    }

    xhr.onload = function () {
      const responseHeaders: Record<string, string> = {};
      const headerStr = xhr.getAllResponseHeaders();
      if (headerStr) {
        const headerPairs = headerStr.trim().split("\r\n");
        for (const pair of headerPairs) {
          const idx = pair.indexOf(": ");
          if (idx > 0) {
            responseHeaders[pair.substring(0, idx).toLowerCase()] = pair.substring(idx + 2);
          }
        }
      }
      resolve({
        status: xhr.status,
        statusText: xhr.statusText,
        text: xhr.responseText,
        headers: responseHeaders,
      });
    };

    xhr.onerror = function () {
      reject(new Error("XHR network error"));
    };

    xhr.ontimeout = function () {
      reject(new Error("XHR timeout"));
    };

    xhr.timeout = 30000; // 30 seconds
    xhr.send();
  });
}

let options: Required<StartOptions> = {
  delayMinMs: 2000,
  delayMaxMs: 5000,
  stagnantLimit: 4,
  maxTweets: 100, // Testing Phase 2
};

let resumeCursor: string | null = null;

const seenTweetIds = new Set<string>();
const attemptedCursors = new Set<string>();
let requestCount = 0;

// Incremental early stop logic
// Matches main program: src/interceptors/bookmarksInterceptor.ts:447-452
const EARLY_STOP_THRESHOLD = 20;
let consecutiveKnownCount = 0;
let knownBookmarkIds: Set<string> = new Set();

async function runBookmarksLoop(): Promise<void> {
  running = true;
  stopRequested = false;
  requestCount = 0;
  consecutiveKnownCount = 0; // Reset for incremental early stop

  let cursor: string | null = resumeCursor;
  let stagnantCount = 0;
  let lastCursor: string | null = null;
  let hasRequestedInitial = false;
  let finalState: PageState = "stopped";
  let finalMessage = "Stopped";

  postState(
    bookmarksTemplate ? "running" : "waiting_for_template",
    undefined,
    cursor,
  );

  while (!stopRequested) {
    if (!bookmarksTemplate) {
      postState(
        "waiting_for_template",
        "Waiting for initial Bookmarks request…",
        cursor,
      );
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

    const { url, init } = buildNextRequest(
      bookmarksTemplate,
      cursor,
      useCursor,
    );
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

    // Incremental early stop logic
    // Matches main program: src/interceptors/bookmarksInterceptor.ts:521-541
    if (knownBookmarkIds.size > 0) {
      for (const tweet of parsed.tweets) {
        if (knownBookmarkIds.has(tweet.id)) {
          consecutiveKnownCount++;
        } else {
          consecutiveKnownCount = 0; // Reset on new bookmark
        }
      }

      // Check for early stop
      if (consecutiveKnownCount >= EARLY_STOP_THRESHOLD) {
        postToExtension({
          type: "BOOKMARKS_PAGE",
          payload: {
            cursor: parsed.cursor,
            terminated: true,
            tweets: parsed.tweets,
            quotedTweets: parsed.quotedTweets,
            sortIndexByTweetId: parsed.sortIndexByTweetId,
            stats: {
              newTweetIds,
              newQuotedTweetIds: parsed.quotedTweets.length,
              totalSeenTweetIds: seenTweetIds.size,
              requestCount,
            },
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
        stats: {
          newTweetIds,
          newQuotedTweetIds: parsed.quotedTweets.length,
          totalSeenTweetIds: seenTweetIds.size,
          requestCount,
        },
      },
    });

    if (parsed.terminated) {
      finalState = "done";
      finalMessage = "Terminate instruction received";
      break;
    }

    if (!parsed.cursor) {
      stagnantCount += 1;
    } else if (
      lastCursor &&
      parsed.cursor === lastCursor &&
      newTweetIds === 0
    ) {
      stagnantCount += 1;
    } else {
      stagnantCount = 0;
    }

    lastCursor = parsed.cursor;
    cursor = parsed.cursor;
    resumeCursor = cursor;

    postState(
      "running",
      `Fetched page ${requestCount} (new: ${newTweetIds})`,
      cursor,
    );

    if (stagnantCount >= options.stagnantLimit) {
      finalState = "done";
      finalMessage = `Stagnant cursor/no new data for ${stagnantCount} rounds`;
      break;
    }

    // Check maxTweets limit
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
  // Note: Phase 2 auto-start is handled by background.ts after all API requests complete
}

interface ParentQueueEntry {
  parentId: string;
  childTweetIds: string[];
}

// Communicate with background.ts via postMessage for API calls
// (pageScript can't directly call localhost API due to CSP)
async function fetchPendingParentsViaBackground(
  limit: number = 10,
): Promise<ParentQueueEntry[]> {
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

    // Request pending parents via extension messaging
    postToExtension({
      type: "GET_PENDING_PARENTS",
      requestId,
      limit,
    });

    // Timeout after 10 seconds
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

  // Get or derive TweetDetail template
  let activeTemplate = tweetDetailTemplate;

  if (!activeTemplate && bookmarksTemplate) {
    console.log("[x-bookmark] No TweetDetail template, trying to derive from Bookmarks...");
    activeTemplate = deriveTweetDetailTemplate(bookmarksTemplate);
    if (activeTemplate) {
      tweetDetailTemplate = activeTemplate;
      postToExtension({
        type: "DETAIL_TEMPLATE_CAPTURED",
        payload: { template: activeTemplate },
      });
    }
  }

  if (!activeTemplate) {
    postState(
      "phase2_waiting",
      "Waiting for TweetDetail template... Visit any tweet page to capture it.",
      null,
    );

    // Wait for template with timeout
    const maxWait = 60000; // 60 seconds
    const start = Date.now();
    while (!tweetDetailTemplate && Date.now() - start < maxWait && !stopRequested) {
      await sleep(500);
    }

    activeTemplate = tweetDetailTemplate;
    if (!activeTemplate) {
      finalState = "error";
      finalMessage = "TweetDetail template not captured. Visit a tweet page first.";
      running = false;
      postState(finalState, finalMessage, null);
      return;
    }
  }

  postState("phase2_running", "Fetching parent tweets...", null);

  while (!stopRequested) {
    // Fetch pending parent IDs via background.ts (CSP blocks direct localhost access)
    const pending = await fetchPendingParentsViaBackground(5);
    if (pending.length === 0) {
      finalState = "done";
      finalMessage = `Phase 2 complete: ${fetchedCount} fetched, ${failedCount} failed`;
      break;
    }

    for (const entry of pending) {
      if (stopRequested) break;

      const { parentId } = entry;
      console.log(`[x-bookmark] Fetching parent tweet: ${parentId}`);

      try {
        const { url, init } = buildTweetDetailRequest(activeTemplate!, parentId);

        // Add delay before request
        const delay = jitterDelay(options.delayMinMs, options.delayMaxMs);
        await sleep(delay);

        console.log(`[x-bookmark] Requesting TweetDetail (XHR):`, url.substring(0, 150));

        // Use XHR instead of fetch (X uses XHR for GraphQL requests)
        const headers = init.headers as Record<string, string>;
        const res = await xhrRequest(url, init.method || "GET", headers);
        console.log(`[x-bookmark] TweetDetail response status:`, res.status);
        const contentType = res.headers["content-type"] || "";

        // Check for HTTP errors first
        if (res.status < 200 || res.status >= 300) {
          console.error(`[x-bookmark] HTTP error for ${parentId}:`, {
            status: res.status,
            statusText: res.statusText,
            contentType,
            body: res.text.substring(0, 500),
          });
          postToExtension({
            type: "PARENT_TWEET_RESULT",
            payload: { parentId, tweet: null, error: `HTTP ${res.status}: ${res.text.substring(0, 100)}` },
          });
          failedCount++;
          continue;
        }

        if (!contentType.includes("application/json")) {
          console.error(`[x-bookmark] Non-JSON response for ${parentId}:`, {
            status: res.status,
            contentType,
            body: res.text.substring(0, 500),
          });
          postToExtension({
            type: "PARENT_TWEET_RESULT",
            payload: { parentId, tweet: null, error: `Non-JSON response (${res.status}): ${res.text.substring(0, 100)}` },
          });
          failedCount++;
          continue;
        }

        const text = res.text;
        let json: any;
        try {
          json = JSON.parse(text);
        } catch {
          console.error(`[x-bookmark] JSON parse error for ${parentId}`);
          postToExtension({
            type: "PARENT_TWEET_RESULT",
            payload: { parentId, tweet: null, error: "JSON parse error" },
          });
          failedCount++;
          continue;
        }

        const tweet = parseTweetDetailResponse(json);
        if (tweet) {
          console.log(`[x-bookmark] Successfully fetched parent: ${parentId}`);
          fetchedCount++;
        } else {
          console.log(`[x-bookmark] Parent unavailable: ${parentId}`);
          failedCount++;
        }

        // Send result to extension (which forwards to API)
        postToExtension({
          type: "PARENT_TWEET_RESULT",
          payload: {
            parentId,
            tweet,
            error: tweet ? undefined : "Tweet unavailable or deleted",
          },
        });

        postState(
          "phase2_running",
          `Fetching parent tweets... (${fetchedCount} fetched, ${failedCount} failed)`,
          null,
        );
      } catch (err) {
        console.error(`[x-bookmark] Error fetching parent ${parentId}:`, err);
        postToExtension({
          type: "PARENT_TWEET_RESULT",
          payload: {
            parentId,
            tweet: null,
            error: err instanceof Error ? err.message : "Unknown error",
          },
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

function maybeCaptureTemplate(request: Request, bodyText?: string): void {
  const template = buildTemplateFromRequest(request, bodyText);
  bookmarksTemplate = template;
  postToExtension({ type: "TEMPLATE_CAPTURED", payload: { template } });
}

function maybeCaptureDetailTemplate(request: Request, bodyText?: string): void {
  const template = buildTemplateFromRequest(request, bodyText);
  tweetDetailTemplate = template;
  postToExtension({ type: "DETAIL_TEMPLATE_CAPTURED", payload: { template } });
}

function isExtensionCommand(data: unknown): data is ExtensionToPageMessage {
  if (!data || typeof data !== "object") return false;
  const source = (data as { source?: unknown }).source;
  const type = (data as { type?: unknown }).type;
  return source === EXT_SOURCE && type === "COMMAND";
}

if (!alreadyInjected) {
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window) return;
    if (!isExtensionCommand(event.data)) return;

    const payload = event.data.payload;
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
        delayMinMs:
          typeof nextOptions.delayMinMs === "number"
            ? nextOptions.delayMinMs
            : options.delayMinMs,
        delayMaxMs:
          typeof nextOptions.delayMaxMs === "number"
            ? nextOptions.delayMaxMs
            : options.delayMaxMs,
        stagnantLimit:
          typeof nextOptions.stagnantLimit === "number"
            ? nextOptions.stagnantLimit
            : options.stagnantLimit,
        maxTweets:
          typeof nextOptions.maxTweets === "number"
            ? nextOptions.maxTweets
            : options.maxTweets,
      };

      const resume = payload.resume;
      if (resume?.template) {
        bookmarksTemplate = resume.template;
      }
      if (typeof resume?.cursor !== "undefined") {
        resumeCursor = resume.cursor || null;
      }
      // Set known bookmark IDs for incremental early stop
      if (resume?.knownBookmarkIds && Array.isArray(resume.knownBookmarkIds)) {
        knownBookmarkIds = new Set(resume.knownBookmarkIds);
        console.log(`[x-bookmark] Incremental mode: ${knownBookmarkIds.size} known bookmarks`);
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
        delayMinMs:
          typeof nextOptions.delayMinMs === "number"
            ? nextOptions.delayMinMs
            : options.delayMinMs,
        delayMaxMs:
          typeof nextOptions.delayMaxMs === "number"
            ? nextOptions.delayMaxMs
            : options.delayMaxMs,
        stagnantLimit:
          typeof nextOptions.stagnantLimit === "number"
            ? nextOptions.stagnantLimit
            : options.stagnantLimit,
        maxTweets:
          typeof nextOptions.maxTweets === "number"
            ? nextOptions.maxTweets
            : options.maxTweets,
      };

      const resume = payload.resume;
      if (resume?.template) {
        tweetDetailTemplate = resume.template;
      }

      void runParentTweetsLoop();
      return;
    }
  });

  (() => {
    const originalFetch = window.fetch.bind(window);

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      let request: Request;
      try {
        request = new Request(input, init);
      } catch {
        return await originalFetch(input as any, init as any);
      }

      const url = request.url;

      // Debug: log all graphql requests
      if (url.includes("/i/api/graphql/")) {
        console.log("[x-bookmark] GraphQL request:", url.substring(0, 150));
      }

      const looksLikeBookmarks = isBookmarksGraphqlUrl(url);
      const looksLikeTweetDetail = isTweetDetailGraphqlUrl(url);

      if (looksLikeBookmarks) {
        console.log(
          "[x-bookmark] Bookmarks request detected!",
          url.substring(0, 150),
        );
      }

      if (looksLikeTweetDetail) {
        console.log(
          "[x-bookmark] TweetDetail request detected!",
          url.substring(0, 150),
        );
      }

      let bodyText: string | undefined;
      if (
        (looksLikeBookmarks || looksLikeTweetDetail) &&
        request.method.toUpperCase() === "POST"
      ) {
        try {
          bodyText = await request.clone().text();
        } catch {
          bodyText = undefined;
        }
      }

      const response = await originalFetch(request);

      // Capture Bookmarks template
      if (looksLikeBookmarks && !bookmarksTemplate) {
        try {
          console.log("[x-bookmark] Capturing Bookmarks template...");
          maybeCaptureTemplate(request, bodyText);
          console.log(
            "[x-bookmark] Bookmarks template captured:",
            !!bookmarksTemplate,
          );
        } catch (err) {
          console.error("[x-bookmark] Error capturing Bookmarks template:", err);
        }
      }

      // Capture TweetDetail template
      if (looksLikeTweetDetail && !tweetDetailTemplate) {
        try {
          console.log("[x-bookmark] Capturing TweetDetail template...");
          maybeCaptureDetailTemplate(request, bodyText);
          console.log(
            "[x-bookmark] TweetDetail template captured:",
            !!tweetDetailTemplate,
          );
        } catch (err) {
          console.error(
            "[x-bookmark] Error capturing TweetDetail template:",
            err,
          );
        }
      }

      // Parent tweet capture mode: capture X's own TweetDetail response (no manual requests)
      if (looksLikeTweetDetail && parentFetchTargetId && !parentFetchCompleted) {
        void maybeCaptureParentFromFetch(request, response, bodyText);
      }

      return response;
    };

    // Also hook XMLHttpRequest since X uses it for GraphQL
    const OriginalXHR = window.XMLHttpRequest;

    class HookedXHR extends OriginalXHR {
      private _url: string = "";
      private _method: string = "";
      private _requestHeaders: Record<string, string> = {};
      private _requestBody: string | undefined;

      open(
        method: string,
        url: string | URL,
        async: boolean = true,
        username?: string | null,
        password?: string | null,
      ): void {
        this._method = method;
        this._url = url.toString();
        super.open(method, url, async, username as any, password as any);
      }

      setRequestHeader(name: string, value: string): void {
        this._requestHeaders[name.toLowerCase()] = value;
        super.setRequestHeader(name, value);
      }

      send(body?: Document | XMLHttpRequestBodyInit | null): void {
        if (typeof body === "string") {
          this._requestBody = body;
        }

        const url = this._url;

        // Debug log
        if (url.includes("/i/api/graphql/")) {
          console.log(
            "[x-bookmark] XHR GraphQL request:",
            url.substring(0, 150),
          );
        }

        const captureXhrTemplate = (
          templateVar: "bookmarks" | "tweetDetail",
        ) => {
          this.addEventListener("load", () => {
            try {
              const currentTemplate =
                templateVar === "bookmarks"
                  ? bookmarksTemplate
                  : tweetDetailTemplate;
              if (!currentTemplate) {
                console.log(`[x-bookmark] Capturing XHR ${templateVar} template...`);
                // Build template from XHR
                const template: BookmarksRequestTemplate = {
                  method: this._method.toUpperCase() as "GET" | "POST",
                  url: this._url,
                  headers: {},
                  body: this._requestBody,
                };

                // Copy relevant headers
                for (const [key, value] of Object.entries(
                  this._requestHeaders,
                )) {
                  const lowerKey = key.toLowerCase();
                  if (
                    lowerKey === "authorization" ||
                    lowerKey === "content-type" ||
                    lowerKey.startsWith("x-")
                  ) {
                    template.headers[key] = value;
                  }
                }

                console.log(`[x-bookmark] Captured headers for ${templateVar}:`, Object.keys(template.headers));

                if (templateVar === "bookmarks") {
                  bookmarksTemplate = template;
                  postToExtension({
                    type: "TEMPLATE_CAPTURED",
                    payload: { template },
                  });
                } else {
                  tweetDetailTemplate = template;
                  postToExtension({
                    type: "DETAIL_TEMPLATE_CAPTURED",
                    payload: { template },
                  });
                }
                console.log(`[x-bookmark] XHR ${templateVar} template captured!`);
              }
            } catch (err) {
              console.error(
                `[x-bookmark] Error capturing XHR ${templateVar} template:`,
                err,
              );
            }
          });
        };

        if (isBookmarksGraphqlUrl(url)) {
          console.log("[x-bookmark] XHR Bookmarks request detected!");
          captureXhrTemplate("bookmarks");
        }

        if (isTweetDetailGraphqlUrl(url)) {
          console.log("[x-bookmark] XHR TweetDetail request detected!");
          captureXhrTemplate("tweetDetail");

          // Parent tweet capture mode: capture X's own TweetDetail response for the current tweet page.
          if (
            parentFetchTargetId &&
            !parentFetchCompleted &&
            requestLooksForTweetId(url, this._requestBody, parentFetchTargetId)
          ) {
            this.addEventListener("load", () => {
              if (!parentFetchTargetId || parentFetchCompleted) return;

              try {
                const status = this.status;
                if (status < 200 || status >= 300) {
                  completeParentFetch(null, `HTTP ${status}`);
                  return;
                }

                const text = this.responseText;
                let json: any;
                try {
                  json = JSON.parse(text);
                } catch {
                  completeParentFetch(null, `JSON parse error (${status})`);
                  return;
                }

                const tweet = parseTweetDetailResponse(json);
                completeParentFetch(
                  tweet,
                  tweet ? undefined : "Tweet unavailable or deleted",
                );
              } catch (err) {
                completeParentFetch(
                  null,
                  err instanceof Error ? err.message : "Failed to parse TweetDetail response",
                );
              }
            });
          }
        }

        super.send(body);
      }
    }

    (window as any).XMLHttpRequest = HookedXHR;
    console.log("[x-bookmark] Hooked into XMLHttpRequest");

    postState("idle", "Injected", null);

    // If this is a dedicated parent-tweet fetch page, fail fast instead of hanging forever.
    if (parentFetchTargetId) {
      parentFetchTimeoutId = window.setTimeout(() => {
        completeParentFetch(null, "Timed out waiting for TweetDetail response");
      }, 30000);
    }
  })();
}
