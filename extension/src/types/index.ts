/**
 * Shared Types for TweetPins Extension
 * Centralized type definitions used across background, content, page scripts, and popup
 */

import type { RequestCategory, InterceptedRequest, InterceptedResponse } from "../request_interceptor";

// Re-export request interceptor types
export type { RequestCategory, InterceptedRequest, InterceptedResponse };

// ============================================================================
// Constants
// ============================================================================

export const EXT_SOURCE = "tweetpins-extension" as const;

// ============================================================================
// Tweet & Bookmark Records
// ============================================================================

export interface TweetRecord {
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

export interface BookmarkRecord {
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

// ============================================================================
// Request Templates
// ============================================================================

export interface BookmarksRequestTemplate {
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: string;
}

// ============================================================================
// Page State
// ============================================================================

export type PageState =
  | "idle"
  | "waiting_for_template"
  | "running"
  | "phase2_waiting"
  | "phase2_running"
  | "stopped"
  | "done"
  | "error";

export interface PageStatePayload {
  state: PageState;
  message?: string;
  cursor?: string | null;
}

// ============================================================================
// Start Options & Resume Payloads
// ============================================================================

export interface StartOptions {
  delayMinMs?: number;
  delayMaxMs?: number;
  stagnantLimit?: number;
  maxTweets?: number; // 0 = unlimited
}

export interface ResumePayload {
  cursor?: string | null;
  template?: BookmarksRequestTemplate | null;
  knownBookmarkIds?: string[]; // For incremental early stop
}

export interface Phase2ResumePayload {
  template?: BookmarksRequestTemplate | null;
}

// ============================================================================
// Page Event Messages (Page -> Extension)
// ============================================================================

export interface ParentTweetResultPayload {
  parentId: string;
  tweet: TweetRecord | null;
  error?: string;
}

export interface BookmarksPagePayload {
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

export type PageEventMessage =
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
  | {
      source: typeof EXT_SOURCE;
      type: "STATE";
      payload: PageStatePayload;
    };

// ============================================================================
// Extension to Page Messages (Extension -> Page)
// ============================================================================

export type ExtensionToPageMessage =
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

// ============================================================================
// Background Script Meta Types
// ============================================================================

export type MetaKey = "progress" | "bookmarksTemplate" | "tweetDetailTemplate";
export type ExtendedMetaKey = MetaKey | "phase2Worker";

export interface ProgressMeta {
  running: boolean;
  state: PageState;
  message?: string;
  lastCursor: string | null;
  pages: number;
  updatedAt: string | null;
}

export interface Phase2WorkerMeta {
  running: boolean;
  tabId: number | null;
  currentParentId: string | null;
  fetched: number;
  failed: number;
  iterations: number;
  updatedAt: string | null;
}

// ============================================================================
// Popup / UI Types
// ============================================================================

export interface ExtensionStatus {
  ok: boolean;
  status?: {
    running: boolean;
    state: string;
    message?: string;
    lastCursor: string | null;
    pages: number;
    tweets: number;
    bookmarks: number;
    updatedAt: string | null;
  };
  error?: string;
}

export interface ParentQueueStats {
  pending: number;
  fetched: number;
  failed: number;
}

// ============================================================================
// API Response Types
// ============================================================================

export interface IngestPageResponse {
  ok: boolean;
  newTweets?: number;
  newBookmarks?: number;
  error?: string;
}

export interface StateResponse {
  ok: boolean;
}

export interface ParentQueueResponse {
  ok: boolean;
  pending: Array<{ parentId: string; childTweetIds: string[] }>;
  stats: ParentQueueStats;
}

export interface KnownBookmarksResponse {
  ok: boolean;
  ids: string[];
  count: number;
}

export interface BuildParentQueueResponse {
  ok: boolean;
  added?: number;
}

// ============================================================================
// Parent Queue Response (Page Script communication)
// ============================================================================

export interface ParentQueueResponseMessage {
  source: typeof EXT_SOURCE;
  type: "PARENT_QUEUE_RESPONSE";
  requestId: string;
  pending: Array<{ parentId: string; childTweetIds: string[] }>;
}
