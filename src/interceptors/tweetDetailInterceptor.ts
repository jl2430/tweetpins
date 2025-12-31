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
  isSuspended?: boolean;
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

  private getGraphQLErrorMessage(response: TweetDetailResponse): string | null {
    const errors = response.errors;
    if (!Array.isArray(errors) || errors.length === 0) {
      return null;
    }
    const messages = errors
      .map(err => String(err?.message || '').trim())
      .filter(Boolean);
    return messages.length > 0 ? messages.join('; ') : 'Unknown GraphQL error';
  }

  private classifyUnavailableFromResponse(
    response: TweetDetailResponse,
    tweetId: string
  ): TweetFetchResult | null {
    const graphQLError = this.getGraphQLErrorMessage(response);
    if (graphQLError) {
      const lower = graphQLError.toLowerCase();
      if (
        lower.includes('not found') ||
        lower.includes('notfound') ||
        lower.includes('does not exist') ||
        lower.includes('no status found')
      ) {
        return {
          tweet: null,
          isDeleted: true,
          error: `Tweet unavailable: ${graphQLError}`,
        };
      }
      if (lower.includes('suspended')) {
        return {
          tweet: null,
          isSuspended: true,
          error: `Account suspended: ${graphQLError}`,
        };
      }
      if (
        lower.includes('protected') ||
        lower.includes('unauthorized') ||
        lower.includes('forbidden')
      ) {
        return {
          tweet: null,
          isProtected: true,
          error: `Tweet is protected or forbidden: ${graphQLError}`,
        };
      }
    }

    const tweetResultObj = response.data?.tweetResult as unknown as Record<string, unknown> | undefined;
    if (tweetResultObj && !('result' in tweetResultObj)) {
      return {
        tweet: null,
        isDeleted: true,
        error: 'Tweet unavailable (empty tweetResult)',
      };
    }

    const directResult = response.data?.tweetResult?.result as
      | { __typename?: string; tombstone?: { text?: { text?: string } } }
      | undefined;
    if (directResult?.__typename === 'TweetTombstone') {
      const tombstoneText = directResult.tombstone?.text?.text?.trim();
      const lower = (tombstoneText || '').toLowerCase();
      if (lower.includes('suspended')) {
        return {
          tweet: null,
          isSuspended: true,
          error: tombstoneText || 'Account suspended',
        };
      }
      if (lower.includes('protected')) {
        return {
          tweet: null,
          isProtected: true,
          error: tombstoneText || 'Tweet is from a protected account',
        };
      }
      return {
        tweet: null,
        isDeleted: true,
        error: tombstoneText || 'Tweet unavailable',
      };
    }

    const instructions = response.data?.threaded_conversation_with_injections_v2?.instructions;
    if (Array.isArray(instructions)) {
      for (const instruction of instructions) {
        const entries = instruction.entries || (instruction.entry ? [instruction.entry] : []);
        for (const entry of entries) {
          if (!entry?.entryId?.startsWith(`tweet-${tweetId}`)) {
            continue;
          }

          const entryResult = (entry as any)?.content?.itemContent?.tweet_results?.result as
            | { __typename?: string; tombstone?: { text?: { text?: string } } }
            | undefined;
          if (!entryResult) {
            return {
              tweet: null,
              isDeleted: true,
              error: 'Tweet unavailable (missing tweet result)',
            };
          }
          if (entryResult.__typename === 'TweetTombstone') {
            const tombstoneText = entryResult.tombstone?.text?.text?.trim();
            const lower = (tombstoneText || '').toLowerCase();
            if (lower.includes('suspended')) {
              return {
                tweet: null,
                isSuspended: true,
                error: tombstoneText || 'Account suspended',
              };
            }
            return {
              tweet: null,
              isDeleted: true,
              error: tombstoneText || 'Tweet unavailable',
            };
          }
        }
      }
    }

    return null;
  }

  private shouldRetry(result: TweetFetchResult): boolean {
    if (result.tweet) {
      return false;
    }
    if (result.isDeleted || result.isProtected || result.isSuspended) {
      return false;
    }

    const error = (result.error || '').trim();
    if (!error) {
      return true;
    }

    if (
      error.startsWith('Tweet unavailable') ||
      error.includes('empty tweetResult') ||
      error.includes('missing tweet result') ||
      error.includes('Unsupported TweetDetail response shape') ||
      error === 'Failed to parse tweet from response'
    ) {
      return false;
    }

    const statusMatch = error.match(/status (\d{3})/);
    if (statusMatch) {
      const status = Number(statusMatch[1]);
      if (status === 404 || status === 410) {
        return false;
      }
      if (status === 401 || status === 403) {
        return false;
      }
      return true;
    }

    return true;
  }

  private async extractTweetOnce(tweetId: string): Promise<TweetFetchResult> {
    let capturedResponse: TweetDetailResponse | null = null;
    let responseError: string | null = null;
    const tweetDetailTimeoutMs =
      this.config.graphql.tweetDetailResponseTimeout || this.config.graphql.responseTimeout;
    let resolveCaptured: (() => void) | null = null;
    const capturedSignal = new Promise<void>((resolve) => {
      resolveCaptured = resolve;
    });

    const settleCaptured = () => {
      if (resolveCaptured) {
        resolveCaptured();
        resolveCaptured = null;
      }
    };

    const responseHandler = async (response: Response) => {
      const url = response.url();

      if (!isTweetDetailEndpoint(url, this.config.graphql.tweetDetailPattern)) {
        return;
      }

      // Extra safety: only capture TweetDetail for the tweet we navigated to.
      const postData = response.request().postData();
      if (!url.includes(tweetId) && !(postData && postData.includes(tweetId))) {
        return;
      }

      // Already captured (or failed) for this attempt
      if (capturedResponse || responseError) {
        return;
      }

      if (!isSuccessfulResponse(response.status())) {
        responseError = `Request failed with status ${response.status()}`;
        settleCaptured();
        return;
      }

      try {
        const contentType = response.headers()['content-type'];
        if (!isJsonResponse(contentType)) {
          responseError = `Unexpected content type: ${contentType || 'unknown'}`;
          settleCaptured();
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
      } finally {
        settleCaptured();
      }
    };

    try {
      this.page.on('response', responseHandler);

      const tweetUrl = buildTweetUrl(tweetId);
      logger.debug(`Navigating to ${tweetUrl}`);

      const navigationResponse = await this.page.goto(tweetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: tweetDetailTimeoutMs,
      });

      const navStatus = navigationResponse?.status();
      if (navStatus === 404 || navStatus === 410) {
        logger.warn(`Tweet ${tweetId} returned HTTP ${navStatus}`);
        return {
          tweet: null,
          isDeleted: true,
          error: `Tweet unavailable (HTTP ${navStatus})`,
        };
      }

      // Quick page-content check to avoid long waits when X serves an error page without GraphQL.
      await this.page.waitForTimeout(250);
      let pageContent = await this.page.content();

      // Single check for all status types
      let pageStatus = this.checkPageStatus(pageContent);
      if (pageStatus) {
        return this.buildStatusResult(pageStatus, tweetId);
      }

      const maxWaitMs = tweetDetailTimeoutMs;
      const firstWaitMs = Math.min(3000, maxWaitMs);
      let didCapture = await Promise.race([
        capturedSignal.then(() => true),
        this.page.waitForTimeout(firstWaitMs).then(() => false),
      ]);

      if (!didCapture && !capturedResponse && !responseError) {
        // Sometimes the error message appears after hydration; re-check once before waiting the full timeout.
        pageContent = await this.page.content();

        pageStatus = this.checkPageStatus(pageContent);
        if (pageStatus) {
          return this.buildStatusResult(pageStatus, tweetId);
        }

        const remainingMs = Math.max(0, maxWaitMs - firstWaitMs);
        if (remainingMs > 0) {
          didCapture = await Promise.race([
            capturedSignal.then(() => true),
            this.page.waitForTimeout(remainingMs).then(() => false),
          ]);
        }
      }

      if (responseError) {
        return { tweet: null, error: responseError };
      }

      if (!capturedResponse) {
        // Final page check before returning a timeout.
        pageContent = await this.page.content();
        pageStatus = this.checkPageStatus(pageContent);
        if (pageStatus) {
          return this.buildStatusResult(pageStatus, tweetId);
        }

        return {
          tweet: null,
          error: didCapture
            ? 'No TweetDetail response captured'
            : `Timed out waiting for TweetDetail response (${tweetDetailTimeoutMs}ms)`,
        };
      }

      const tweet = parseTweetDetailResponse(capturedResponse);
      if (!tweet) {
        const unavailable = this.classifyUnavailableFromResponse(capturedResponse, tweetId);
        if (unavailable) {
          if (unavailable.isSuspended) {
            logger.warn(`Tweet ${tweetId} is from a suspended account`);
          } else if (unavailable.isProtected) {
            logger.warn(`Tweet ${tweetId} is from a protected account`);
          } else if (unavailable.isDeleted) {
            logger.warn(`Tweet ${tweetId} appears to be deleted/unavailable`);
          }
          return unavailable;
        }

        const graphQLError = this.getGraphQLErrorMessage(capturedResponse);
        if (graphQLError) {
          return {
            tweet: null,
            error: `GraphQL error: ${graphQLError}`,
          };
        }

        return {
          tweet: null,
          error: 'Unsupported TweetDetail response shape',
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
      this.page.off('response', responseHandler);
    }
  }

  /**
   * Extract a single tweet by ID
   * @param tweetId - The tweet ID to extract
   * @param returnToBookmarks - Whether to return to bookmarks page after extraction
   */
  async extractTweet(tweetId: string, returnToBookmarks: boolean = true): Promise<TweetFetchResult> {
    const bookmarksUrl = getBookmarksUrl();
    const maxRetries = Math.max(1, this.config.scraping.maxRetries || 1);
    let lastResult: TweetFetchResult = { tweet: null, error: 'Unknown error' };
    try {
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        if (attempt > 1) {
          logger.warn(
            `Retrying tweet ${tweetId} (attempt ${attempt}/${maxRetries}) after: ${lastResult.error || 'Unknown error'}`
          );
        }

        lastResult = await this.extractTweetOnce(tweetId);

        if (lastResult.tweet || lastResult.isDeleted || lastResult.isProtected || lastResult.isSuspended) {
          return lastResult;
        }

        if (!this.shouldRetry(lastResult)) {
          return lastResult;
        }

        if (attempt < maxRetries) {
          await this.page.waitForTimeout(1000);
        }
      }

      return lastResult;
    } finally {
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

  // Pre-compiled indicator patterns for status detection
  private static readonly STATUS_INDICATORS = {
    deleted: [
      'This Tweet was deleted',
      'This post was deleted',
      'This Tweet is unavailable',
      'This post is unavailable',
      'Hmm...this page doesn',
      'This Tweet is from an account that no longer exists',
      "This account doesn't exist",
      '该推文不存在',
      '此推文不存在',
      '该推文已被删除',
      '此推文已被删除',
      '该页面不存在',
      '此页面不存在',
    ],
    suspended: [
      'Account suspended',
      'This account has been suspended',
      '该账号已被冻结',
      '该帐号已被冻结',
      '此账号已被冻结',
      '此帐号已被冻结',
      '账户已被冻结',
      '帐户已被冻结',
      '被封禁',
      '已封禁',
    ],
    protected: [
      'These Tweets are protected',
      "This account's Tweets are protected",
      "You're unable to view this Tweet",
      'Sorry, you are not authorized to see this status',
      '这些推文受保护',
      '这些帖子受保护',
    ],
  } as const;

  /**
   * Check page content for status indicators (suspended, protected, deleted)
   * Returns the detected status or null if none found
   */
  private checkPageStatus(pageContent: string): 'suspended' | 'protected' | 'deleted' | null {
    // Check in order of priority: suspended > protected > deleted
    for (const indicator of TweetDetailInterceptor.STATUS_INDICATORS.suspended) {
      if (pageContent.includes(indicator)) {
        return 'suspended';
      }
    }
    for (const indicator of TweetDetailInterceptor.STATUS_INDICATORS.protected) {
      if (pageContent.includes(indicator)) {
        return 'protected';
      }
    }
    for (const indicator of TweetDetailInterceptor.STATUS_INDICATORS.deleted) {
      if (pageContent.includes(indicator)) {
        return 'deleted';
      }
    }
    return null;
  }

  /**
   * Build TweetFetchResult from page status
   */
  private buildStatusResult(status: 'suspended' | 'protected' | 'deleted', tweetId: string): TweetFetchResult {
    const messages = {
      suspended: 'Account suspended',
      protected: 'Tweet is from a protected account',
      deleted: 'Tweet has been deleted or is unavailable',
    };
    logger.warn(`Tweet ${tweetId} status: ${status}`);
    return {
      tweet: null,
      isSuspended: status === 'suspended',
      isProtected: status === 'protected',
      isDeleted: status === 'deleted',
      error: messages[status],
    };
  }

  /**
   * Get a random delay within the configured range
   */
  private getRandomDelay(): number {
    const { min, max } = this.config.scraping.requestDelay;
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
}
