/**
 * Content Script for TweetPins Extension
 * Bridges communication between page script and background service worker
 */

import {
  EXT_SOURCE,
  type PageEventMessage,
  type ExtensionToPageMessage,
  type BookmarksRequestTemplate,
  type BookmarksPagePayload,
  type ParentTweetResultPayload,
  type PageStatePayload,
  type StartOptions,
  type ResumePayload,
  type Phase2ResumePayload,
} from "./types";

// ============================================================================
// Type Guards
// ============================================================================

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

function postToPage(message: ExtensionToPageMessage): void {
  window.postMessage(message, "*");
}

function isPageMessage(data: unknown): data is PageToExtensionMessage {
  if (!data || typeof data !== "object") return false;
  const source = (data as { source?: unknown }).source;
  return source === EXT_SOURCE;
}

// ============================================================================
// Message Handling
// ============================================================================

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
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: "PARENT_QUEUE_RESPONSE",
          requestId,
          pending: response?.pending || [],
        },
        "*"
      );
    } catch (err) {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: "PARENT_QUEUE_RESPONSE",
          requestId,
          pending: [],
        },
        "*"
      );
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

// ============================================================================
// Page Script Injection
// ============================================================================

// Inject page script synchronously using blocking script element
// This ensures fetch hook is in place before any network requests
const scriptUrl = chrome.runtime.getURL("dist/pageScript.js");
const script = document.createElement("script");
script.src = scriptUrl;
script.async = false; // Ensure synchronous loading
document.documentElement.insertBefore(
  script,
  document.documentElement.firstChild
);

chrome.runtime.sendMessage({
  type: "CONTENT_SCRIPT_READY",
  payload: { url: location.href },
});
