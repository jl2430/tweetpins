/**
 * Bookmarks Interceptor (Layer 1)
 *
 * Intercepts GraphQL responses when browsing the bookmarks page.
 * Extracts tweet data directly from the network response instead of DOM parsing.
 */

import { Page, Response } from 'playwright';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Config, Tweet, BookmarksResponse } from '../types';
import {
  parseBookmarksResponse,
  extractAllTweetsFromBookmarks,
  extractQuotedTweets,
} from '../parsers/graphqlParser';
import {
  isBookmarksEndpoint,
  isJsonResponse,
  isSuccessfulResponse,
  getBookmarksUrl,
} from './responseFilter';
import { logger } from '../utils/logger';

// ============================================================================
// Types
// ============================================================================

export interface BookmarksBatch {
  mainTweets: Tweet[];
  quotedTweets: Tweet[];
  cursor: string | null;
  sortIndexByTweetId?: Record<string, string>;
  rawResponse?: unknown;
}

export interface InterceptionResult {
  batches: BookmarksBatch[];
  totalMainTweets: number;
  totalQuotedTweets: number;
  errors: string[];
}

// ============================================================================
// Bookmarks Interceptor
// ============================================================================

export class BookmarksInterceptor {
  private page: Page;
  private config: Config;
  private pendingResponses: Map<string, Promise<BookmarksBatch | null>>;
  private collectedBatches: BookmarksBatch[];
  private isIntercepting: boolean;
  private responseHandler: ((response: Response) => void) | null;
  private seenTweetIds: Set<string>; // Track seen tweet IDs for deduplication
  private lastBookmarksRequestUrl: string | null; // Used for cursor-based pagination
  private lastBookmarksRequestHeaders: Record<string, string> | null; // Used for cursor-based pagination
  private lastCursor: string | null; // Track last seen cursor for pagination

  constructor(page: Page, config: Config) {
    this.page = page;
    this.config = config;
    this.pendingResponses = new Map();
    this.collectedBatches = [];
    this.isIntercepting = false;
    this.responseHandler = null;
    this.seenTweetIds = new Set();
    this.lastBookmarksRequestUrl = null;
    this.lastBookmarksRequestHeaders = null;
    this.lastCursor = null;
  }

  /**
   * Promise timeout helper (prevents hangs on response body retrieval).
   */
  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let timeoutId: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<T>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(label)), timeoutMs);
    });

    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  /**
   * Wait briefly for pending response processors without blocking indefinitely.
   */
  private async waitForPendingResponses(timeoutMs: number): Promise<void> {
    const start = Date.now();
    while (this.pendingResponses.size > 0 && Date.now() - start < timeoutMs) {
      await this.page.waitForTimeout(250);
    }

    if (this.pendingResponses.size > 0) {
      logger.debug(`Pending responses still processing after ${timeoutMs}ms, continuing...`);
    }
  }

  /**
   * Start intercepting GraphQL responses
   */
  async startInterception(): Promise<void> {
    if (this.isIntercepting) {
      return;
    }

    this.isIntercepting = true;
    this.collectedBatches = []; // Reset collected batches
    this.seenTweetIds = new Set(); // Reset seen tweet IDs
    this.lastBookmarksRequestUrl = null;
    this.lastBookmarksRequestHeaders = null;
    this.lastCursor = null;
    this.responseHandler = (response: Response) => {
      this.handleResponse(response);
    };
    this.page.on('response', this.responseHandler);

    logger.info('Started GraphQL response interception');
  }

  /**
   * Stop intercepting GraphQL responses and cleanup resources
   */
  async stopInterception(): Promise<void> {
    if (!this.isIntercepting && !this.responseHandler) {
      return;
    }

    // Remove event listener
    if (this.responseHandler) {
      this.page.off('response', this.responseHandler);
      this.responseHandler = null;
    }
    this.isIntercepting = false;

    // Clear pending responses to prevent memory leaks
    if (this.pendingResponses.size > 0) {
      logger.debug(`Clearing ${this.pendingResponses.size} pending responses`);
      this.pendingResponses.clear();
    }

    logger.info('Stopped GraphQL response interception');
  }

  /**
   * Cleanup all resources (call when done with this interceptor)
   */
  cleanup(): void {
    this.stopInterception();
    this.collectedBatches = [];
    this.seenTweetIds.clear();
    this.lastBookmarksRequestUrl = null;
    this.lastBookmarksRequestHeaders = null;
    this.lastCursor = null;
  }

  /**
   * Handle a network response
   */
  private handleResponse(response: Response): void {
    const url = response.url();

    // Check if this is a Bookmarks GraphQL response
    if (!isBookmarksEndpoint(url, this.config.graphql.bookmarksPattern)) {
      return;
    }

    // Capture request template (URL + headers) for cursor-based pagination.
    // Do not log header values here (auth tokens).
    try {
      const request = response.request();
      this.lastBookmarksRequestUrl = request.url();
      this.lastBookmarksRequestHeaders = request.headers();
    } catch {
      // Best-effort only
    }

    logger.info(`Captured Bookmarks GraphQL response: ${url.slice(80, 140)}...`);

    // Check if response is successful
    if (!isSuccessfulResponse(response.status())) {
      logger.warn(`Bookmarks request failed with status ${response.status()}`);
      return;
    }

    // Process the response asynchronously
    const responseId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const processPromise = this.withTimeout(
      this.processBookmarksResponse(response, responseId),
      this.config.graphql.responseTimeout,
      `Bookmarks response processing timed out (${this.config.graphql.responseTimeout}ms)`
    ).catch((error) => {
      logger.warn(`Bookmarks response processing failed: ${error}`);
      return null;
    });
    this.pendingResponses.set(responseId, processPromise);

    processPromise.then(batch => {
      logger.info(`Processed batch ${this.collectedBatches.length}: ${batch?.mainTweets.length || 0} tweets`);
    });

    processPromise.finally(() => {
      this.pendingResponses.delete(responseId);
    });
  }

  /**
   * Process a Bookmarks GraphQL response
   */
  private async processBookmarksResponse(
    response: Response,
    responseId: string
  ): Promise<BookmarksBatch | null> {
    try {
      // Get response body
      const contentType = response.headers()['content-type'];
      if (!isJsonResponse(contentType)) {
        return null;
      }

      const data = await this.withTimeout(
        response.json(),
        this.config.graphql.responseTimeout,
        `Timeout reading Bookmarks response JSON (${this.config.graphql.responseTimeout}ms)`
      );

      // Save raw response if configured
      if (this.config.extraction.saveRawResponses) {
        await this.saveRawResponse(data, responseId);
      }

      // Parse the response
      const { mainTweets, quotedTweets, cursor, sortIndexByTweetId } = extractAllTweetsFromBookmarks(
        data as BookmarksResponse,
        this.config.scraping.maxQuoteDepth
      );

      logger.info(
        `Parsed ${mainTweets.length} main tweets, ${quotedTweets.length} quoted tweets`
      );

      // Track last cursor seen (even if this batch ends up being skipped)
      this.lastCursor = cursor;

      // Filter out duplicates based on tweet IDs
      const uniqueMainTweets: Tweet[] = [];
      const newMainTweetIds: string[] = [];
      const uniqueSortIndexByTweetId: Record<string, string> = {};

      for (const tweet of mainTweets) {
        if (!this.seenTweetIds.has(tweet.id)) {
          this.seenTweetIds.add(tweet.id);
          uniqueMainTweets.push(tweet);
          newMainTweetIds.push(tweet.id);
          const sortIndex = sortIndexByTweetId[tweet.id];
          if (sortIndex) {
            uniqueSortIndexByTweetId[tweet.id] = sortIndex;
          }
        }
      }

      const uniqueQuotedTweets: Tweet[] = [];
      for (const tweet of quotedTweets) {
        if (!this.seenTweetIds.has(tweet.id)) {
          this.seenTweetIds.add(tweet.id);
          uniqueQuotedTweets.push(tweet);
        }
      }

      logger.debug(`New unique tweets: ${newMainTweetIds.length} main, ${uniqueQuotedTweets.length} quoted`);

      // Skip if no new unique tweets
      if (uniqueMainTweets.length === 0 && uniqueQuotedTweets.length === 0) {
        logger.debug('No new unique tweets in this response, skipping');
        return null;
      }

      const batch: BookmarksBatch = {
        mainTweets: uniqueMainTweets,
        quotedTweets: uniqueQuotedTweets,
        cursor,
        sortIndexByTweetId: uniqueSortIndexByTweetId,
        rawResponse: this.config.extraction.saveRawResponses ? data : undefined,
      };

      // Store in collected batches for later retrieval
      this.collectedBatches.push(batch);

      return batch;
    } catch (error) {
      logger.error(`Failed to process Bookmarks response: ${error}`);
      return null;
    }
  }

  // ============================================================================
  // Cursor-based Pagination (Fallback when UI scrolling stops triggering requests)
  // ============================================================================

  /**
   * Build a Bookmarks GraphQL URL with the given cursor, based on the last captured request URL.
   */
  private buildBookmarksUrlWithCursor(cursor: string): string | null {
    if (!this.lastBookmarksRequestUrl) {
      return null;
    }

    try {
      const url = new URL(this.lastBookmarksRequestUrl);
      const variablesParam = url.searchParams.get('variables');
      if (!variablesParam) {
        return null;
      }

      const variables = JSON.parse(variablesParam) as Record<string, unknown>;
      variables.cursor = cursor;

      url.searchParams.set('variables', JSON.stringify(variables));
      return url.toString();
    } catch (error) {
      logger.warn(`Failed to build cursor pagination URL: ${error}`);
      return null;
    }
  }

  /**
   * Build request headers safe to set from in-page `fetch`.
   * Keep only `authorization` and `x-*` headers (avoid forbidden headers like cookie/user-agent).
   */
  private buildSafeFetchHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (!this.lastBookmarksRequestHeaders) {
      return headers;
    }

    for (const [key, value] of Object.entries(this.lastBookmarksRequestHeaders)) {
      const lowerKey = key.toLowerCase();
      if (lowerKey === 'authorization' || lowerKey.startsWith('x-')) {
        headers[lowerKey] = value;
      }
    }

    return headers;
  }

  /**
   * Trigger a Bookmarks request for the next page via cursor.
   * The response will be captured by the normal response interceptor.
   */
  private async triggerCursorPagination(cursor: string): Promise<boolean> {
    const url = this.buildBookmarksUrlWithCursor(cursor);
    if (!url) {
      return false;
    }

    const headers = this.buildSafeFetchHeaders();

    try {
      const result = await this.page.evaluate(async ({ url, headers }) => {
        const res = await fetch(url, { headers, credentials: 'include' });
        // Consume the body to ensure the request completes (avoids intermittent hangs on body retrieval).
        await res.text();
        return { ok: res.ok, status: res.status };
      }, { url, headers });

      if (!result.ok) {
        logger.warn(`Cursor pagination request failed: status=${result.status}`);
      }

      return result.ok;
    } catch (error) {
      logger.warn(`Failed to trigger cursor pagination: ${error}`);
      return false;
    }
  }

  /**
   * Wait for a new processed batch to appear (after triggering a request).
   */
  private async waitForNewBatch(
    previousBatchCount: number,
    timeoutMs: number
  ): Promise<BookmarksBatch | null> {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      if (this.collectedBatches.length > previousBatchCount) {
        return this.collectedBatches[previousBatchCount] || null;
      }

      await this.page.waitForTimeout(250);
    }

    return null;
  }

  /**
   * Save raw GraphQL response for debugging
   */
  private async saveRawResponse(data: unknown, responseId: string): Promise<void> {
    try {
      const rawDir = this.config.extraction.rawResponseDir;
      await fs.mkdir(rawDir, { recursive: true });

      const filename = `bookmarks_${responseId}.json`;
      const filepath = path.join(rawDir, filename);

      await fs.writeFile(filepath, JSON.stringify(data, null, 2));
      logger.debug(`Saved raw response to ${filepath}`);
    } catch (error) {
      logger.warn(`Failed to save raw response: ${error}`);
    }
  }

  /**
   * Navigate to bookmarks page and extract all bookmarks
   * Returns an async generator that yields batches of tweets
   *
   * @param limit - Maximum number of bookmarks to extract (0 or undefined = unlimited)
   * @param startCursor - Cursor to resume from (for pagination)
   * @param knownBookmarkIds - Set of already-processed bookmark IDs (for incremental mode)
   */
  async *extractBookmarks(
    limit?: number,
    startCursor?: string | null,
    knownBookmarkIds?: Set<string>
  ): AsyncGenerator<BookmarksBatch> {
    const configuredLimit = limit ?? this.config.scraping.limit;
    const targetLimit =
      Number.isFinite(configuredLimit) && configuredLimit > 0
        ? configuredLimit
        : Number.POSITIVE_INFINITY;
    let totalExtracted = 0;
    let noNewDataCount = 0;
    const maxNoNewData = 5; // 增加等待次数
    let lastBatchCount = 0;
    let latestCursor: string | null = startCursor ?? null;
    const attemptedCursors = new Set<string>();

    // Early stop tracking for incremental mode
    const EARLY_STOP_THRESHOLD = 20; // Stop after 20 consecutive known bookmarks
    let consecutiveKnownCount = 0;
    const isIncrementalMode = knownBookmarkIds && knownBookmarkIds.size > 0;
    if (isIncrementalMode) {
      logger.info(`Incremental mode: tracking ${knownBookmarkIds.size} known bookmark IDs`);
    }

    try {
      // Start interception before navigation
      await this.startInterception();

      // Navigate to bookmarks page
      logger.info('Navigating to bookmarks page...');
      await this.page.goto(getBookmarksUrl(), {
        waitUntil: 'domcontentloaded',
        timeout: this.config.graphql.responseTimeout,
      });

      // Wait for initial content to load
      await this.page.waitForTimeout(this.config.graphql.scrollDelay);

      // Wait a bit more for initial GraphQL response
      await this.page.waitForTimeout(1500);

      // If resuming from a cursor, ignore any initial batches we might have captured
      // from the first page load (those are likely already processed).
      if (startCursor) {
        lastBatchCount = this.collectedBatches.length;
      }

      // Check for initial batches
      let batchesFromInitial = this.collectedBatches.length;

      // If no initial data, try to trigger it
      if (batchesFromInitial === 0) {
        await this.scroll();
        await this.page.waitForTimeout(2000);
      }

      // Scroll and collect batches
      let scrollAttempts = 0;
      const maxScrollAttempts = this.config.graphql.maxScrollAttempts;

      while (
        totalExtracted < targetLimit &&
        scrollAttempts < maxScrollAttempts
      ) {
        // Wait for any pending responses to be processed
        const pendingBefore = this.pendingResponses.size;
        if (pendingBefore > 0) {
          logger.debug(`Waiting for ${pendingBefore} pending responses...`);
          await this.waitForPendingResponses(5000);
          logger.debug('Pending response wait finished');
        }

        // Also wait a bit for any new responses that might arrive
        await this.page.waitForTimeout(1500);

        // Log current state
        const currentBatches = this.collectedBatches.length;
        const currentSeenIds = this.seenTweetIds.size;
        logger.info(`Scroll ${scrollAttempts}: batches=${currentBatches}, seenIds=${currentSeenIds}, extracted=${totalExtracted}`);

        // Check for new batches in collected batches
        let newBatchesProcessed = 0;
        let earlyStopTriggered = false;
        while (this.collectedBatches.length > lastBatchCount) {
          const batch = this.collectedBatches[lastBatchCount];
          lastBatchCount++;

          if (batch && batch.mainTweets.length > 0) {
            newBatchesProcessed++;

            // Track consecutive known bookmarks for incremental mode early stop
            if (isIncrementalMode) {
              let newInBatch = 0;
              let knownInBatch = 0;
              for (const tweet of batch.mainTweets) {
                if (knownBookmarkIds.has(tweet.id)) {
                  consecutiveKnownCount++;
                  knownInBatch++;
                } else {
                  consecutiveKnownCount = 0; // Reset on new bookmark
                  newInBatch++;
                }
              }
              logger.info(`  Batch stats: ${newInBatch} new, ${knownInBatch} known (consecutive: ${consecutiveKnownCount})`);

              // Check for early stop
              if (consecutiveKnownCount >= EARLY_STOP_THRESHOLD) {
                logger.info(`Reached known bookmarks region (${consecutiveKnownCount} consecutive known), stopping early`);
                earlyStopTriggered = true;
                // Still yield this batch so we get any new tweets from it
              }
            }

            // Limit the tweets if needed
            const remaining = targetLimit - totalExtracted;
            if (batch.mainTweets.length > remaining) {
              batch.mainTweets = batch.mainTweets.slice(0, remaining);
            }

            totalExtracted += batch.mainTweets.length;
            noNewDataCount = 0;
            if (batch.cursor) {
              latestCursor = batch.cursor;
            }

            logger.info(`  → Yielding batch ${lastBatchCount}: ${batch.mainTweets.length} main + ${batch.quotedTweets.length} quoted (total: ${totalExtracted})`);
            yield batch;

            if (totalExtracted >= targetLimit || earlyStopTriggered) {
              break;
            }
          }
        }

        if (newBatchesProcessed > 0) {
          logger.info(`  Processed ${newBatchesProcessed} new batch(es)`);
        }

        // Check for early stop (incremental mode)
        if (earlyStopTriggered) {
          logger.info('Incremental extraction complete (early stop)');
          break;
        }

        // Check if we have enough
        if (totalExtracted >= targetLimit) {
          logger.info(`Reached target limit of ${targetLimit}`);
          break;
        }

        // Prefer cursor-based pagination when available (more reliable than UI scroll).
        const cursorForPagination = latestCursor || this.lastCursor;
        if (
          cursorForPagination &&
          this.lastBookmarksRequestUrl &&
          !attemptedCursors.has(cursorForPagination)
        ) {
          attemptedCursors.add(cursorForPagination);
          logger.info('Requesting next bookmarks page via cursor pagination...');

          const prevBatchCount = this.collectedBatches.length;
          const ok = await this.triggerCursorPagination(cursorForPagination);
          if (ok) {
            const newBatch = await this.waitForNewBatch(
              prevBatchCount,
              this.config.graphql.responseTimeout
            );
            if (newBatch) {
              // Next loop iteration will process and yield it
              continue;
            }
          }
        }

        // Check if no new data - be more lenient
        if (this.collectedBatches.length === lastBatchCount) {
          noNewDataCount++;
          logger.debug(`No new batches (${noNewDataCount}/${maxNoNewData}), will continue scrolling...`);

          // Only stop after many attempts with no new data
          if (noNewDataCount >= maxNoNewData && scrollAttempts > 20) {
            logger.info('No new data after many scroll attempts, stopping');
            break;
          }
        } else {
          // Reset counter if we got new data
          noNewDataCount = 0;
        }

        // Scroll to load more
        logger.debug(`Scrolling (attempt ${scrollAttempts + 1})...`);
        await this.scroll();
        scrollAttempts++;

        // Wait longer for responses to arrive after scroll (like human reading)
        const waitTime = 2000 + Math.random() * 2000;
        logger.debug(`Waiting ${Math.round(waitTime)}ms for responses...`);
        await this.page.waitForTimeout(waitTime);
      }

      logger.info(`Extracted ${totalExtracted} bookmarks in ${this.collectedBatches.length} batches (seen ${this.seenTweetIds.size} unique tweet IDs)`);
    } finally {
      await this.stopInterception();
    }
  }

  /**
   * Scroll the page to trigger loading more bookmarks
   * Uses multiple scroll attempts to ensure content loads
   */
  private async scroll(): Promise<void> {
    // First try to find and click "Show more" buttons inside tweet content
    // IMPORTANT: Only click button elements, exclude navigation links to For You
    const allButtons = await this.page.locator('button, [role="button"]').all();

    // Filter to find valid Show more buttons (exclude navigation links)
    const validButtons = [];
    for (const button of allButtons) {
      const text = await button.textContent();
      const tagName = await button.evaluate(el => el.tagName);
      const href = await button.evaluate(el => el.getAttribute('href') || '');
      const role = await button.evaluate(el => el.getAttribute('role') || '');

      if (text?.trim() === 'Show more' &&
          tagName === 'BUTTON' &&
          !href.startsWith('/explore') &&
          !href.startsWith('/i/connect') &&
          role !== 'link') {
        validButtons.push(button);
      }
    }

    if (validButtons.length > 0) {
      // Click the first visible valid button
      for (const button of validButtons) {
        if (await button.isVisible()) {
          await button.click();
          logger.debug('Clicked Show more button');
          return;
        }
      }
    }

    // Scroll down to load older bookmarks
    // X loads more content when scrolling down to bottom
    await this.page.evaluate(() => {
      const el = document.scrollingElement || document.documentElement;
      el.scrollTo(0, el.scrollHeight);
    });
  }

  /**
   * Extract all bookmarks at once (non-generator version)
   */
  async extractAllBookmarks(limit?: number): Promise<InterceptionResult> {
    const batches: BookmarksBatch[] = [];
    const errors: string[] = [];
    let totalMainTweets = 0;
    let totalQuotedTweets = 0;

    try {
      for await (const batch of this.extractBookmarks(limit)) {
        batches.push(batch);
        totalMainTweets += batch.mainTweets.length;
        totalQuotedTweets += batch.quotedTweets.length;
      }
    } catch (error) {
      errors.push(`Extraction error: ${error}`);
    }

    return {
      batches,
      totalMainTweets,
      totalQuotedTweets,
      errors,
    };
  }
}
