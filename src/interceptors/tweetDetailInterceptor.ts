/**
 * Tweet Detail Interceptor (Layer 2)
 *
 * Fetches individual tweet details by intercepting GraphQL responses.
 * Used primarily for fetching parent tweets of replies.
 */

import { Page, Response } from 'playwright';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Config, Tweet, TweetDetailResponse } from '../types';
import { parseTweetDetailResponse } from '../parsers/graphqlParser';
import {
  isTweetDetailEndpoint,
  isJsonResponse,
  isSuccessfulResponse,
  buildTweetUrl,
  getBookmarksUrl,
} from './responseFilter';
import { logger } from '../utils/logger';

// ============================================================================
// Types
// ============================================================================

export interface TweetFetchResult {
  tweet: Tweet | null;
  error?: string;
  isDeleted?: boolean;
  isProtected?: boolean;
}

// ============================================================================
// Tweet Detail Interceptor
// ============================================================================

export class TweetDetailInterceptor {
  private page: Page;
  private config: Config;

  constructor(page: Page, config: Config) {
    this.page = page;
    this.config = config;
  }

  /**
   * Extract a single tweet by ID
   * @param tweetId - The tweet ID to extract
   * @param returnToBookmarks - Whether to return to bookmarks page after extraction
   */
  async extractTweet(tweetId: string, returnToBookmarks: boolean = true): Promise<TweetFetchResult> {
    let capturedResponse: TweetDetailResponse | null = null;
    let responseError: string | null = null;
    const bookmarksUrl = getBookmarksUrl();

    // Set up response listener
    const responseHandler = async (response: Response) => {
      const url = response.url();

      if (!isTweetDetailEndpoint(url, this.config.graphql.tweetDetailPattern)) {
        return;
      }

      if (!isSuccessfulResponse(response.status())) {
        responseError = `Request failed with status ${response.status()}`;
        return;
      }

      try {
        const contentType = response.headers()['content-type'];
        if (!isJsonResponse(contentType)) {
          return;
        }

        const data = await response.json();

        // Save raw response if configured
        if (this.config.extraction.saveRawResponses) {
          await this.saveRawResponse(data, tweetId);
        }

        capturedResponse = data as TweetDetailResponse;
      } catch (error) {
        responseError = `Failed to parse response: ${error}`;
      }
    };

    try {
      // Register listener
      this.page.on('response', responseHandler);

      // Navigate to tweet page
      const tweetUrl = buildTweetUrl(tweetId);
      logger.debug(`Navigating to ${tweetUrl}`);

      await this.page.goto(tweetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: this.config.graphql.responseTimeout,
      });

      // Wait for the response to be captured
      await this.page.waitForTimeout(2000);

      // Check for various error states
      const pageContent = await this.page.content();

      // Check if tweet is deleted or unavailable
      if (this.isDeletedTweet(pageContent)) {
        logger.warn(`Tweet ${tweetId} appears to be deleted`);
        return {
          tweet: null,
          isDeleted: true,
          error: 'Tweet has been deleted',
        };
      }

      // Check if account is protected
      if (this.isProtectedAccount(pageContent)) {
        logger.warn(`Tweet ${tweetId} is from a protected account`);
        return {
          tweet: null,
          isProtected: true,
          error: 'Tweet is from a protected account',
        };
      }

      // Check for response error
      if (responseError) {
        return {
          tweet: null,
          error: responseError,
        };
      }

      // Parse the captured response
      if (!capturedResponse) {
        return {
          tweet: null,
          error: 'No TweetDetail response captured',
        };
      }

      const tweet = parseTweetDetailResponse(capturedResponse);
      if (!tweet) {
        return {
          tweet: null,
          error: 'Failed to parse tweet from response',
        };
      }

      logger.info(`Successfully extracted tweet ${tweetId}`);
      return { tweet };
    } catch (error) {
      logger.error(`Failed to extract tweet ${tweetId}: ${error}`);
      return {
        tweet: null,
        error: `Extraction failed: ${error}`,
      };
    } finally {
      // Remove listener
      this.page.off('response', responseHandler);

      // Return to bookmarks page if configured
      if (returnToBookmarks && this.page.url() !== bookmarksUrl) {
        await this.page.goto(bookmarksUrl, { waitUntil: 'domcontentloaded' });
        await this.page.waitForTimeout(1000);
      }
    }
  }

  /**
   * Extract multiple tweets by IDs
   */
  async extractTweets(
    tweetIds: string[],
    onProgress?: (completed: number, total: number) => void
  ): Promise<Map<string, TweetFetchResult>> {
    const results = new Map<string, TweetFetchResult>();

    for (let i = 0; i < tweetIds.length; i++) {
      const tweetId = tweetIds[i];

      // Skip if already fetched (deduplication)
      if (results.has(tweetId)) {
        continue;
      }

      const result = await this.extractTweet(tweetId);
      results.set(tweetId, result);

      // Report progress
      if (onProgress) {
        onProgress(i + 1, tweetIds.length);
      }

      // Add delay between requests (rate limiting)
      if (i < tweetIds.length - 1) {
        const delay = this.getRandomDelay();
        await this.page.waitForTimeout(delay);
      }
    }

    return results;
  }

  /**
   * Save raw GraphQL response for debugging
   */
  private async saveRawResponse(data: unknown, tweetId: string): Promise<void> {
    try {
      const rawDir = this.config.extraction.rawResponseDir;
      await fs.mkdir(rawDir, { recursive: true });

      const filename = `tweet_${tweetId}_${Date.now()}.json`;
      const filepath = path.join(rawDir, filename);

      await fs.writeFile(filepath, JSON.stringify(data, null, 2));
      logger.debug(`Saved raw response to ${filepath}`);
    } catch (error) {
      logger.warn(`Failed to save raw response: ${error}`);
    }
  }

  /**
   * Check if the page indicates a deleted tweet
   */
  private isDeletedTweet(pageContent: string): boolean {
    const deletedIndicators = [
      'This Tweet was deleted',
      'This post was deleted',
      'Hmm...this page doesn',
      'This Tweet is from an account that no longer exists',
      "This account doesn't exist",
      'Sorry, you are not authorized to see this status',
    ];

    return deletedIndicators.some(indicator =>
      pageContent.includes(indicator)
    );
  }

  /**
   * Check if the page indicates a protected account
   */
  private isProtectedAccount(pageContent: string): boolean {
    const protectedIndicators = [
      'These Tweets are protected',
      "This account's Tweets are protected",
      "You're unable to view this Tweet",
    ];

    return protectedIndicators.some(indicator =>
      pageContent.includes(indicator)
    );
  }

  /**
   * Get a random delay within the configured range
   */
  private getRandomDelay(): number {
    const { min, max } = this.config.scraping.requestDelay;
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
}
