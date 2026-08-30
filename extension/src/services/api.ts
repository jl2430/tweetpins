/**
 * API Service for TweetPins Extension
 * Typed API client for communicating with the extension-api backend
 */

import {
  API_BASE_URL,
  API_REQUEST_TIMEOUT_MS,
  PENDING_API_TIMEOUT_MS,
} from "../constants";
import type {
  BookmarksPagePayload,
  PageStatePayload,
  ParentTweetResultPayload,
  IngestPageResponse,
  StateResponse,
  ParentQueueResponse,
  KnownBookmarksResponse,
  BuildParentQueueResponse,
} from "../types";

// ============================================================================
// Utilities
// ============================================================================

/**
 * Fetch with timeout using AbortController
 */
async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = API_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ============================================================================
// API Service
// ============================================================================

export class ApiService {
  private baseUrl: string;
  private pendingRequests: number = 0;

  constructor(baseUrl: string = API_BASE_URL) {
    this.baseUrl = baseUrl;
  }

  /**
   * Get the number of pending API requests
   */
  get pendingCount(): number {
    return this.pendingRequests;
  }

  /**
   * Ingest a page of bookmarks
   */
  async ingestPage(payload: BookmarksPagePayload): Promise<IngestPageResponse> {
    this.pendingRequests++;
    try {
      const response = await fetchWithTimeout(`${this.baseUrl}/ingest/page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        console.warn(`[API] POST /ingest/page failed: ${response.status}`);
        return { ok: false, error: `HTTP ${response.status}` };
      }

      const result = await response.json();
      console.log("[API] POST /ingest/page success:", result);
      return result as IngestPageResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      console.warn("[API] POST /ingest/page error:", err);
      return { ok: false, error: message };
    } finally {
      this.pendingRequests--;
    }
  }

  /**
   * Ingest state update
   */
  async ingestState(payload: {
    state: PageStatePayload["state"];
    message?: string;
    cursor?: string | null;
    pages?: number;
  }): Promise<StateResponse> {
    this.pendingRequests++;
    try {
      const response = await fetchWithTimeout(`${this.baseUrl}/ingest/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        console.warn(`[API] POST /ingest/state failed: ${response.status}`);
        return { ok: false };
      }

      const result = await response.json();
      return result as StateResponse;
    } catch (err) {
      console.warn("[API] POST /ingest/state error:", err);
      return { ok: false };
    } finally {
      this.pendingRequests--;
    }
  }

  /**
   * Submit parent tweet result
   */
  async submitParentResult(payload: ParentTweetResultPayload): Promise<StateResponse> {
    this.pendingRequests++;
    try {
      const response = await fetchWithTimeout(`${this.baseUrl}/ingest/parent-result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        console.warn(`[API] POST /ingest/parent-result failed: ${response.status}`);
        return { ok: false };
      }

      const result = await response.json();
      return result as StateResponse;
    } catch (err) {
      console.warn("[API] POST /ingest/parent-result error:", err);
      return { ok: false };
    } finally {
      this.pendingRequests--;
    }
  }

  /**
   * Get pending parents from the queue
   */
  async getParentQueue(limit: number = 10): Promise<ParentQueueResponse> {
    try {
      const response = await fetchWithTimeout(
        `${this.baseUrl}/ingest/parent-queue?limit=${limit}`
      );

      if (!response.ok) {
        console.warn(`[API] GET /ingest/parent-queue failed: ${response.status}`);
        return {
          ok: false,
          pending: [],
          stats: { pending: 0, fetched: 0, failed: 0 },
        };
      }

      const result = await response.json();
      return result as ParentQueueResponse;
    } catch (err) {
      console.warn("[API] GET /ingest/parent-queue error:", err);
      return {
        ok: false,
        pending: [],
        stats: { pending: 0, fetched: 0, failed: 0 },
      };
    }
  }

  /**
   * Build/rebuild the parent queue
   */
  async buildParentQueue(): Promise<BuildParentQueueResponse> {
    try {
      const response = await fetchWithTimeout(`${this.baseUrl}/ingest/build-parent-queue`, {
        method: "POST",
      });

      if (!response.ok) {
        console.warn(`[API] POST /ingest/build-parent-queue failed: ${response.status}`);
        return { ok: false };
      }

      const result = await response.json();
      return result as BuildParentQueueResponse;
    } catch (err) {
      console.warn("[API] POST /ingest/build-parent-queue error:", err);
      return { ok: false };
    }
  }

  /**
   * Get known bookmark IDs for incremental extraction
   */
  async getKnownBookmarks(): Promise<KnownBookmarksResponse> {
    try {
      const response = await fetchWithTimeout(`${this.baseUrl}/ingest/known-bookmarks`);

      if (!response.ok) {
        console.warn(`[API] GET /ingest/known-bookmarks failed: ${response.status}`);
        return { ok: false, ids: [], count: 0 };
      }

      const result = await response.json();
      return result as KnownBookmarksResponse;
    } catch (err) {
      console.warn("[API] GET /ingest/known-bookmarks error:", err);
      return { ok: false, ids: [], count: 0 };
    }
  }

  /**
   * Wait for all pending API requests to complete
   */
  async waitForPending(timeoutMs: number = PENDING_API_TIMEOUT_MS): Promise<void> {
    const start = Date.now();
    while (this.pendingRequests > 0 && Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (this.pendingRequests > 0) {
      console.warn(`[API] Timeout waiting for ${this.pendingRequests} pending requests`);
    }
  }
}

// ============================================================================
// Default Instance
// ============================================================================

export const apiService = new ApiService();
