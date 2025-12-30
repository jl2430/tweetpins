const EXT_SOURCE = "x-bookmark-extension";
const PAGE_SCRIPT_FLAG = "__xBookmarkExtensionPageScriptInjectedV1";
const alreadyInjected = Boolean((window as any)[PAGE_SCRIPT_FLAG]);
if (!alreadyInjected) {
  (window as any)[PAGE_SCRIPT_FLAG] = true;
}

type PageState =
  | "idle"
  | "waiting_for_template"
  | "running"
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
}

interface ExtensionToPageMessage {
  source: typeof EXT_SOURCE;
  type: "COMMAND";
  payload:
    | { command: "START"; options?: StartOptions; resume?: ResumePayload }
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

function parseBookmarksResponse(responseJson: any): {
  tweets: TweetRecord[];
  cursor: string | null;
  sortIndexByTweetId: Record<string, string>;
  terminated: boolean;
} {
  const tweets: TweetRecord[] = [];
  const sortIndexByTweetId: Record<string, string> = {};
  let cursor: string | null = null;
  let terminated = false;

  const instructions =
    responseJson?.data?.bookmark_timeline_v2?.timeline?.instructions ||
    responseJson?.data?.bookmark_timeline?.timeline?.instructions ||
    null;

  if (!Array.isArray(instructions)) {
    return { tweets, cursor, sortIndexByTweetId, terminated };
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
      tweets.push(tweet);
      const sortIndex = safeString(entry?.sortIndex);
      if (sortIndex) {
        sortIndexByTweetId[tweet.id] = sortIndex;
      }
    }
  }

  return { tweets, cursor, sortIndexByTweetId, terminated };
}

function isBookmarksGraphqlUrl(url: string): boolean {
  if (!url.includes("/i/api/graphql/")) return false;
  return url.includes("Bookmarks");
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

let bookmarksTemplate: BookmarksRequestTemplate | null = null;
let running = false;
let stopRequested = false;

let options: Required<StartOptions> = {
  delayMinMs: 2000,
  delayMaxMs: 5000,
  stagnantLimit: 4,
  maxTweets: 100, // Default limit for testing, 0 = unlimited
};

let resumeCursor: string | null = null;

const seenTweetIds = new Set<string>();
const attemptedCursors = new Set<string>();
let requestCount = 0;

async function runBookmarksLoop(): Promise<void> {
  running = true;
  stopRequested = false;
  requestCount = 0;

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

    postToExtension({
      type: "BOOKMARKS_PAGE",
      payload: {
        cursor: parsed.cursor,
        terminated: parsed.terminated,
        tweets: parsed.tweets,
        sortIndexByTweetId: parsed.sortIndexByTweetId,
        stats: {
          newTweetIds,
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
}

function maybeCaptureTemplate(request: Request, bodyText?: string): void {
  const template = buildTemplateFromRequest(request, bodyText);
  bookmarksTemplate = template;
  postToExtension({ type: "TEMPLATE_CAPTURED", payload: { template } });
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

      void runBookmarksLoop();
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

      if (looksLikeBookmarks) {
        console.log(
          "[x-bookmark] Bookmarks request detected!",
          url.substring(0, 150),
        );
      }

      let bodyText: string | undefined;
      if (looksLikeBookmarks && request.method.toUpperCase() === "POST") {
        try {
          bodyText = await request.clone().text();
        } catch {
          bodyText = undefined;
        }
      }

      const response = await originalFetch(request);

      if (!looksLikeBookmarks) {
        return response;
      }

      try {
        if (!bookmarksTemplate) {
          console.log("[x-bookmark] Capturing template...");
          maybeCaptureTemplate(request, bodyText);
          console.log("[x-bookmark] Template captured:", !!bookmarksTemplate);
        }
      } catch (err) {
        console.error("[x-bookmark] Error capturing template:", err);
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

        if (isBookmarksGraphqlUrl(url)) {
          console.log("[x-bookmark] XHR Bookmarks request detected!");

          this.addEventListener("load", () => {
            try {
              if (!bookmarksTemplate) {
                console.log("[x-bookmark] Capturing XHR template...");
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

                bookmarksTemplate = template;
                postToExtension({
                  type: "TEMPLATE_CAPTURED",
                  payload: { template },
                });
                console.log("[x-bookmark] XHR Template captured!");
              }
            } catch (err) {
              console.error("[x-bookmark] Error capturing XHR template:", err);
            }
          });
        }

        super.send(body);
      }
    }

    (window as any).XMLHttpRequest = HookedXHR;
    console.log("[x-bookmark] Hooked into XMLHttpRequest");

    postState("idle", "Injected", null);
  })();
}
