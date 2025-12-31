const EXT_SOURCE = "x-bookmark-extension";

type PageToExtensionMessage =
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
  | {
      source: typeof EXT_SOURCE;
      type: "GET_PENDING_PARENTS";
      requestId: string;
      limit?: number;
    }
  | { source: typeof EXT_SOURCE; type: "STATE"; payload: PageStatePayload };

type ExtensionToPageMessage =
  | {
      source: typeof EXT_SOURCE;
      type: "COMMAND";
      payload: {
        command: "START";
        options?: StartOptions;
        resume?: ResumePayload;
      };
    }
  | {
      source: typeof EXT_SOURCE;
      type: "COMMAND";
      payload: {
        command: "START_PHASE2";
        options?: StartOptions;
        resume?: Phase2ResumePayload;
      };
    }
  | {
      source: typeof EXT_SOURCE;
      type: "COMMAND";
      payload: { command: "STOP" };
    };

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

interface ParentTweetResultPayload {
  parentId: string;
  tweet: TweetRecord | null;
  error?: string;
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

function postToPage(message: ExtensionToPageMessage): void {
  window.postMessage(message, "*");
}

function isPageMessage(data: unknown): data is PageToExtensionMessage {
  if (!data || typeof data !== "object") return false;
  const source = (data as { source?: unknown }).source;
  return source === EXT_SOURCE;
}

window.addEventListener("message", async (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!isPageMessage(event.data)) return;

  // Handle GET_PENDING_PARENTS request from pageScript
  if (event.data.type === "GET_PENDING_PARENTS") {
    const { requestId, limit } = event.data;
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_PENDING_PARENTS",
        limit: limit || 10,
      });
      // Send response back to pageScript
      window.postMessage({
        source: EXT_SOURCE,
        type: "PARENT_QUEUE_RESPONSE",
        requestId,
        pending: response?.pending || [],
      }, "*");
    } catch (err) {
      window.postMessage({
        source: EXT_SOURCE,
        type: "PARENT_QUEUE_RESPONSE",
        requestId,
        pending: [],
      }, "*");
    }
    return;
  }

  chrome.runtime.sendMessage({
    type: "PAGE_EVENT",
    payload: event.data,
  });
});

chrome.runtime.onMessage.addListener((message: any) => {
  if (!message || message.type !== "EXT_COMMAND") return;
  postToPage({
    source: EXT_SOURCE,
    type: "COMMAND",
    payload: message.payload,
  });
});

// Inject page script synchronously using blocking script element
// This ensures fetch hook is in place before any network requests
const scriptUrl = chrome.runtime.getURL("dist/pageScript.js");
const script = document.createElement("script");
script.src = scriptUrl;
script.async = false; // Ensure synchronous loading
document.documentElement.insertBefore(
  script,
  document.documentElement.firstChild,
);

chrome.runtime.sendMessage({
  type: "CONTENT_SCRIPT_READY",
  payload: { url: location.href },
});
