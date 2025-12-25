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

  constructor(page: Page, config: Config) {
    this.page = page;
    this.config = config;
    this.pendingResponses = new Map();
    this.collectedBatches = [];
    this.isIntercepting = false;
    this.responseHandler = null;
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
    this.responseHandler = (response: Response) => {
      this.handleResponse(response);
    };
    this.page.on('response', this.responseHandler);

    logger.info('Started GraphQL response interception');
  }

  /**
   * Stop intercepting GraphQL responses
   */
  async stopInterception(): Promise<void> {
    if (!this.isIntercepting || !this.responseHandler) {
      return;
    }

    this.page.off('response', this.responseHandler);
    this.responseHandler = null;
    this.isIntercepting = false;

    logger.info('Stopped GraphQL response interception');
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

    logger.info(`Captured Bookmarks GraphQL response`);

    // Check if response is successful
    if (!isSuccessfulResponse(response.status())) {
      logger.warn(`Bookmarks request failed with status ${response.status()}`);
      return;
    }

    // Process the response asynchronously
    const responseId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const processPromise = this.processBookmarksResponse(response, responseId);
    this.pendingResponses.set(responseId, processPromise);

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

      const data = await response.json();

      // Save raw response if configured
      if (this.config.extraction.saveRawResponses) {
        await this.saveRawResponse(data, responseId);
      }

      // Parse the response
      const { mainTweets, quotedTweets, cursor } = extractAllTweetsFromBookmarks(
        data as BookmarksResponse,
        this.config.scraping.maxQuoteDepth
      );

      logger.info(
        `Parsed ${mainTweets.length} main tweets, ${quotedTweets.length} quoted tweets`
      );

      const batch: BookmarksBatch = {
        mainTweets,
        quotedTweets,
        cursor,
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
   */
  async *extractBookmarks(
    limit?: number,
    startCursor?: string | null
  ): AsyncGenerator<BookmarksBatch> {
    const targetLimit = limit ?? this.config.scraping.limit;
    let totalExtracted = 0;
    let noNewDataCount = 0;
    const maxNoNewData = 3;
    let lastBatchCount = 0;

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
      await this.page.waitForTimeout(1000);

      // Scroll and collect batches
      let scrollAttempts = 0;

      while (
        totalExtracted < targetLimit &&
        scrollAttempts < this.config.graphql.maxScrollAttempts
      ) {
        // Wait for any pending responses to be processed
        if (this.pendingResponses.size > 0) {
          await Promise.all(this.pendingResponses.values());
        }

        // Check for new batches in collected batches
        while (this.collectedBatches.length > lastBatchCount) {
          const batch = this.collectedBatches[lastBatchCount];
          lastBatchCount++;

          if (batch && batch.mainTweets.length > 0) {
            // Limit the tweets if needed
            const remaining = targetLimit - totalExtracted;
            if (batch.mainTweets.length > remaining) {
              batch.mainTweets = batch.mainTweets.slice(0, remaining);
            }

            totalExtracted += batch.mainTweets.length;
            noNewDataCount = 0;

            yield batch;

            if (totalExtracted >= targetLimit) {
              break;
            }
          }
        }

        // Check if we have enough
        if (totalExtracted >= targetLimit) {
          break;
        }

        // Check if no new data
        if (this.collectedBatches.length === lastBatchCount) {
          noNewDataCount++;
        }

        // Check if we should stop
        if (noNewDataCount >= maxNoNewData) {
          logger.info('No new data after multiple scroll attempts, stopping');
          break;
        }

        // Scroll to load more
        await this.scroll();
        scrollAttempts++;

        // Wait for responses
        await this.page.waitForTimeout(this.config.graphql.scrollDelay);
      }

      logger.info(`Extracted ${totalExtracted} bookmarks in total`);
    } finally {
      await this.stopInterception();
    }
  }

  /**
   * Scroll the page to trigger loading more bookmarks
   */
  private async scroll(): Promise<void> {
    await this.page.evaluate(() => {
      window.scrollBy(0, window.innerHeight * 2);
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
