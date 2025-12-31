/**
 * X Bookmark Extractor
 *
 * Dual-layer architecture for extracting bookmarks:
 * - Layer 1 (BookmarksInterceptor): Extracts bookmarks via GraphQL response interception
 * - Layer 2 (TweetDetailInterceptor): Fetches parent tweets for replies
 */

import { BrowserManager } from './browser/browserManager';
import { Database } from './storage/database';
import { BookmarksInterceptor } from './interceptors/bookmarksInterceptor';
import { TweetDetailInterceptor } from './interceptors/tweetDetailInterceptor';
import { ParentTweetQueue } from './queues/parentTweetQueue';
import { ProgressTracker } from './utils/progressTracker';
import { buildBookmarkRecord, updateBookmarkWithParent } from './parsers/tweetParser';
import { logger } from './utils/logger';
import { config } from './config/config';
import { Statistics, Tweet, Bookmark } from './types';

// ============================================================================
// CLI Options
// ============================================================================

type CliOptions = {
  all: boolean;
  full: boolean;  // Force full extraction (ignore existing data)
  limit?: number;
  parentsLimit?: number;
  help: boolean;
};

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = { all: false, full: false, help: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    if (arg === '--all') {
      options.all = true;
      continue;
    }

    if (arg === '--full' || arg === '-f') {
      options.full = true;
      continue;
    }

    if (arg === '--limit' || arg === '-l') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Missing value for --limit');
      }
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --limit value: ${value}`);
      }
      options.limit = parsed;
      i++;
      continue;
    }

    if (arg.startsWith('--limit=')) {
      const value = arg.split('=')[1] ?? '';
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --limit value: ${value}`);
      }
      options.limit = parsed;
      continue;
    }

    if (arg === '--parents-limit') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Missing value for --parents-limit');
      }
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --parents-limit value: ${value}`);
      }
      options.parentsLimit = parsed;
      i++;
      continue;
    }

    if (arg.startsWith('--parents-limit=')) {
      const value = arg.split('=')[1] ?? '';
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --parents-limit value: ${value}`);
      }
      options.parentsLimit = parsed;
      continue;
    }
  }

  return options;
}

function logCliHelp(): void {
  logger.info('Usage:');
  logger.info('  npm run dev -- [--all] [--full] [--limit N] [--parents-limit N]');
  logger.info('  npm run extract -- [--all] [--full] [--limit N] [--parents-limit N]');
  logger.info('');
  logger.info('Options:');
  logger.info('  --all             Extract all bookmarks (no limit)');
  logger.info('  --full, -f        Force full extraction (ignore existing data)');
  logger.info('  --limit, -l N     Extract at most N bookmarks (0 means unlimited)');
  logger.info('  --parents-limit N Fetch at most N parent tweets in Phase 2 (0 means unlimited)');
  logger.info('  --help, -h        Show this help');
  logger.info('');
  logger.info('By default, incremental mode is used if data exists.');
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Random delay for rate limiting
 */
async function randomDelay(): Promise<void> {
  const { min, max } = config.scraping.requestDelay;
  const delay = Math.floor(Math.random() * (max - min + 1)) + min;
  await new Promise((resolve) => setTimeout(resolve, delay));
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientError(error: unknown): boolean {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return (
      message.includes('timeout') ||
      message.includes('network') ||
      message.includes('econnreset') ||
      message.includes('econnrefused') ||
      message.includes('socket hang up') ||
      message.includes('aborted')
    );
  }

  return false;
}

type RetryOptions = {
  maxAttempts?: number;
  initialDelay?: number;
  maxDelay?: number;
  backoffFactor?: number;
  context?: string;
  isRetryable?: (error: unknown) => boolean;
};

async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const initialDelay = options.initialDelay ?? 1000;
  const maxDelay = options.maxDelay ?? 30000;
  const backoffFactor = options.backoffFactor ?? 2;

  let delay = initialDelay;
  let lastError: unknown = new Error('Unknown error');

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (options.isRetryable && !options.isRetryable(error)) {
        throw error;
      }

      if (attempt === maxAttempts) {
        break;
      }

      const errorMsg = error instanceof Error ? error.message : String(error);
      const context = options.context ? `[${options.context}] ` : '';
      logger.warn(
        `${context}Attempt ${attempt}/${maxAttempts} failed: ${errorMsg}. Retrying in ${delay}ms...`
      );

      await sleep(delay);
      delay = Math.min(delay * backoffFactor, maxDelay);
    }
  }

  const context = options.context ? `[${options.context}] ` : '';
  logger.error(`${context}All ${maxAttempts} attempts failed`);
  throw lastError;
}

/**
 * Format statistics for logging
 */
function logStatistics(stats: Statistics): void {
  stats.totalTweets = stats.mainTweets + stats.quotedTweets + stats.parentTweets + stats.threadTweets;

  logger.info('\n========================================');
  logger.info('  Extraction Complete! Statistics:');
  logger.info('========================================');
  logger.info(`  Bookmarks Processed: ${stats.processedBookmarks}`);
  logger.info(`  Total Tweets: ${stats.totalTweets}`);
  logger.info(`    - Main Tweets: ${stats.mainTweets}`);
  logger.info(`    - Quoted Tweets: ${stats.quotedTweets}`);
  logger.info(`    - Parent Tweets: ${stats.parentTweets}`);
  logger.info(`    - Thread Tweets: ${stats.threadTweets}`);
  logger.info(`  Media URLs: ${stats.mediaUrls}`);
  if (stats.errors > 0) {
    logger.info(`  Errors: ${stats.errors}`);
  }
  logger.info(`  Data saved to ${config.storage.dataDir}/`);
  logger.info('========================================\n');
}

// ============================================================================
// Phase 1: Bookmark Extraction (Layer 1)
// ============================================================================

async function extractBookmarksPhase(
  bookmarksInterceptor: BookmarksInterceptor,
  parentQueue: ParentTweetQueue,
  db: Database,
  progress: ProgressTracker,
  stats: Statistics,
  bookmarkLimit: number,
  knownBookmarkIds?: Set<string>
): Promise<void> {
  logger.info('\n========================================');
  logger.info('  Phase 1: Extracting Bookmarks');
  logger.info('========================================\n');

  logger.info(`Bookmark limit: ${bookmarkLimit > 0 ? bookmarkLimit : 'unlimited'}`);

  const startCursor = progress.getLastCursor();
  if (startCursor) {
    logger.info(`Resuming from cursor: ${startCursor.slice(0, 20)}...`);
  }

  try {
    for await (const batch of bookmarksInterceptor.extractBookmarks(
      bookmarkLimit,
      startCursor,
      knownBookmarkIds
    )) {
      // Process main tweets
      for (const tweet of batch.mainTweets) {
        const wasProcessed = progress.isBookmarkProcessed(tweet.id);

        // Always upsert main tweet (safe for reruns)
        await db.saveTweet(tweet);
        if (!wasProcessed) {
          stats.mainTweets++;
          stats.mediaUrls += tweet.media.length;
        }

        // Queue parent tweet for Layer 2 if this is a reply
        if (!wasProcessed && tweet.relationships.isReply && tweet.relationships.replyToId) {
          parentQueue.addParentId(tweet.relationships.replyToId, tweet.id);
          logger.debug(`  Queued parent tweet: ${tweet.relationships.replyToId}`);
        }

        // Build and save bookmark record (merge on reruns so we never wipe prior parent/thread state)
        const quotesForThisTweet = batch.quotedTweets.filter(
          qt => qt.relationships.quotedTweetId === tweet.id ||
                tweet.relationships.quotedTweetId === qt.id
        );
        const sortIndex = batch.sortIndexByTweetId?.[tweet.id];
        const existingBookmark = await db.getBookmarkByTweetId(tweet.id);
        const createdAtTime = tweet.metadata.createdAt.getTime();
        const existingBookmarkedAtTime = existingBookmark?.bookmarkedAt instanceof Date
          ? existingBookmark.bookmarkedAt.getTime()
          : NaN;
        const existingBookmarkedAt = Number.isFinite(existingBookmarkedAtTime) &&
          Number.isFinite(createdAtTime) &&
          existingBookmarkedAtTime >= createdAtTime
          ? existingBookmark!.bookmarkedAt
          : undefined;

        const incomingBookmark = buildBookmarkRecord(tweet, quotesForThisTweet, null, {
          bookmarkedAt: existingBookmarkedAt,
          sortIndex,
        });

        const mergedRelatedTweetIds = existingBookmark
          ? [
              ...existingBookmark.relatedTweetIds,
              ...incomingBookmark.relatedTweetIds.filter(id => !existingBookmark.relatedTweetIds.includes(id)),
            ]
          : incomingBookmark.relatedTweetIds;

        const mergedExtractionStatus = existingBookmark
          ? {
              mainTweet: existingBookmark.extractionStatus.mainTweet || incomingBookmark.extractionStatus.mainTweet,
              quotedTweets: existingBookmark.extractionStatus.quotedTweets || incomingBookmark.extractionStatus.quotedTweets,
              conversationThread:
                existingBookmark.extractionStatus.conversationThread || incomingBookmark.extractionStatus.conversationThread,
            }
          : incomingBookmark.extractionStatus;

        const bookmark: Bookmark = existingBookmark
          ? {
              ...existingBookmark,
              bookmarkedAt: incomingBookmark.bookmarkedAt,
              sortIndex: sortIndex || existingBookmark.sortIndex,
              relatedTweetIds: mergedRelatedTweetIds,
              extractionStatus: mergedExtractionStatus,
              isFullyExtracted:
                mergedExtractionStatus.mainTweet &&
                mergedExtractionStatus.quotedTweets &&
                mergedExtractionStatus.conversationThread,
              lastUpdated: new Date(),
            }
          : incomingBookmark;
        await db.saveBookmark(bookmark);

        if (wasProcessed) {
          continue;
        }

        progress.markBookmarkProcessed(tweet.id);
        stats.processedBookmarks++;

        logger.info(
          `  [${stats.processedBookmarks}] @${tweet.author.username}: ${tweet.content.text.slice(0, 50)}...`
        );
      }

      // Save quoted tweets
      for (const quotedTweet of batch.quotedTweets) {
        await db.saveTweet(quotedTweet);
        stats.quotedTweets++;
        stats.mediaUrls += quotedTweet.media.length;
      }

      // Update cursor and save progress
      if (batch.cursor) {
        progress.setLastCursor(batch.cursor);
      }
      progress.updateFromQueue(parentQueue.serialize());
      await progress.save();

      // Rate limiting
      await randomDelay();
    }

    // Move to parents phase
    progress.setPhase('parents');
    await progress.save();

    logger.info(`\nPhase 1 complete: ${stats.processedBookmarks} bookmarks processed`);
  } catch (error) {
    logger.error(`Phase 1 failed: ${error}`);
    stats.errors++;
    throw error;
  }
}

// ============================================================================
// Phase 2: Parent Tweet Fetching (Layer 2)
// ============================================================================

async function fetchParentTweetsPhase(
  tweetDetailInterceptor: TweetDetailInterceptor,
  parentQueue: ParentTweetQueue,
  db: Database,
  progress: ProgressTracker,
  stats: Statistics,
  parentsLimit?: number
): Promise<void> {
  const queueStats = parentQueue.getStats();

  if (queueStats.pending === 0) {
    logger.info('\nNo parent tweets to fetch, skipping Phase 2');
    return;
  }

  logger.info('\n========================================');
  logger.info('  Phase 2: Fetching Parent Tweets');
  logger.info('========================================\n');
  logger.info(`  Pending: ${queueStats.pending} parent tweets`);
  if (typeof parentsLimit === 'number' && parentsLimit > 0) {
    logger.info(`  Parents limit (this run): ${parentsLimit}`);
  }

  let processed = 0;

  while (parentQueue.hasUnfetched()) {
    if (typeof parentsLimit === 'number' && parentsLimit > 0 && processed >= parentsLimit) {
      logger.info(`\nReached parents limit (${parentsLimit}); stopping Phase 2 early`);
      break;
    }

    const parentId = parentQueue.getNextUnfetched();
    if (!parentId) break;

    processed++;
    logger.info(`  [${processed}/${queueStats.pending}] Fetching parent: ${parentId}`);

    try {
      const result = await withRetry(
        () => tweetDetailInterceptor.extractTweet(parentId, false),
        {
          maxAttempts: 3,
          initialDelay: 2000,
          context: `Parent ${parentId}`,
          isRetryable: isTransientError,
        }
      );

      if (result.tweet) {
        // Save parent tweet
        await db.saveTweet(result.tweet);
        stats.parentTweets++;
        stats.mediaUrls += result.tweet.media.length;

        // Update child bookmarks with parent context
        const childTweetIds = parentQueue.getChildTweetIds(parentId);
        for (const childId of childTweetIds) {
          const existingBookmark = await db.getBookmarkByTweetId(childId);
          if (existingBookmark) {
            const updatedBookmark = updateBookmarkWithParent(existingBookmark, result.tweet);
            await db.saveBookmark(updatedBookmark);
          }
        }

        parentQueue.markFetched(parentId, true);
        logger.info(`    Successfully extracted parent @${result.tweet.author.username}`);
      } else {
        // Handle unavailable parent tweets
        parentQueue.markFetched(parentId, false, result.error);
        logger.warn(`    Parent unavailable: ${result.error}`);

        // Update child bookmarks with error
        const childTweetIds = parentQueue.getChildTweetIds(parentId);
        for (const childId of childTweetIds) {
          const existingBookmark = await db.getBookmarkByTweetId(childId);
          if (existingBookmark) {
            const updatedBookmark = updateBookmarkWithParent(
              existingBookmark,
              null,
              result.error || 'Parent tweet unavailable'
            );
            await db.saveBookmark(updatedBookmark);
          }
        }
      }
    } catch (error) {
      parentQueue.markFetched(parentId, false, String(error));
      stats.errors++;
      logger.error(`    Failed to fetch parent: ${error}`);
    }

    // Update progress
    progress.updateFromQueue(parentQueue.serialize());
    await progress.save();

    // Rate limiting
    await randomDelay();
  }

  // Mark as complete if we drained the queue; otherwise leave progress as 'parents'
  const remainingStats = parentQueue.getStats();
  progress.setPhase(remainingStats.pending === 0 ? 'completed' : 'parents');
  await progress.save();

  logger.info(
    `\nPhase 2 ${remainingStats.pending === 0 ? 'complete' : 'paused'}: ` +
    `${remainingStats.fetched} fetched, ${remainingStats.failed} failed, ${remainingStats.pending} remaining`
  );
}

// ============================================================================
// Main Entry Point
// ============================================================================

async function main() {
  let bookmarkLimit = config.scraping.limit;
  let parentsLimit: number | undefined;
  let forceFullExtraction = false;
  try {
    const cli = parseCliOptions(process.argv.slice(2));
    if (cli.help) {
      logCliHelp();
      return;
    }

    bookmarkLimit = cli.all ? 0 : (cli.limit ?? bookmarkLimit);
    parentsLimit = cli.parentsLimit;
    forceFullExtraction = cli.full;
  } catch (error) {
    logger.error(String(error));
    logCliHelp();
    process.exit(1);
  }

  const browserManager = new BrowserManager();
  const db = new Database();

  const stats: Statistics = {
    processedBookmarks: 0,
    totalTweets: 0,
    mainTweets: 0,
    quotedTweets: 0,
    parentTweets: 0,
    threadTweets: 0,
    mediaUrls: 0,
    errors: 0,
  };

  try {
    logger.info('========================================');
    logger.info('  X Bookmark Extractor (GraphQL Mode)');
    logger.info('========================================\n');
    logger.info(`Bookmark limit: ${bookmarkLimit > 0 ? bookmarkLimit : 'unlimited'}`);

    // 1. Load progress tracker
    const progress = await ProgressTracker.load(config);
    progress.logSummary();

    // 2. Initialize database
    await db.init();

    // 3. Check for existing data and determine extraction mode
    const existingBookmarkCount = await db.getBookmarkCount();
    const hasExistingData = existingBookmarkCount > 0;
    const isIncrementalMode = hasExistingData && !forceFullExtraction;

    logger.info(`Mode: ${isIncrementalMode ? 'INCREMENTAL' : 'FULL'} (${existingBookmarkCount} existing bookmarks)`);
    if (forceFullExtraction && hasExistingData) {
      logger.info('  --full flag specified, forcing full extraction');
    }

    // 4. Connect to browser
    const { page } = await browserManager.connect();

    // 5. Create parent queue from progress
    const parentQueue = new ParentTweetQueue(progress.getQueueData());

    // 6. Create interceptors
    const bookmarksInterceptor = new BookmarksInterceptor(page, config);
    const tweetDetailInterceptor = new TweetDetailInterceptor(page, config);

    // 7. Execute phases based on progress state
    const currentPhase = progress.getPhase();

    // Prepare knownBookmarkIds for incremental mode
    let knownBookmarkIds: Set<string> | undefined;

    if (currentPhase === 'completed') {
      if (isIncrementalMode) {
        // Incremental mode: reset for new extraction but keep processedBookmarkIds
        logger.info('Previous extraction completed. Resetting for incremental update...');
        progress.resetForIncremental();
        parentQueue.clear();
        // Use processedBookmarkIds for early stop detection
        knownBookmarkIds = new Set(progress.getProcessedBookmarkIds());
      } else {
        // Full mode: clear everything
        logger.info('Previous extraction completed. Starting fresh (full extraction)...');
        await progress.clear();
        parentQueue.clear();
      }
    } else if (isIncrementalMode && currentPhase === 'bookmarks') {
      // Resuming bookmarks phase in incremental mode
      knownBookmarkIds = new Set(progress.getProcessedBookmarkIds());
    }

    if (currentPhase === 'bookmarks' || currentPhase === 'completed') {
      // Phase 1: Extract bookmarks
      await extractBookmarksPhase(
        bookmarksInterceptor,
        parentQueue,
        db,
        progress,
        stats,
        bookmarkLimit,
        knownBookmarkIds
      );
    } else {
      logger.info('Resuming from Phase 2 (parent tweets)...');
    }

    // Phase 2: Fetch parent tweets
    await fetchParentTweetsPhase(
      tweetDetailInterceptor,
      parentQueue,
      db,
      progress,
      stats,
      parentsLimit
    );

    // 7. Log statistics
    logStatistics(stats);

    // 8. Display database statistics
    const tweetCount = await db.getTweetCount();
    const bookmarkCount = await db.getBookmarkCount();
    logger.info(`Database contains ${tweetCount} tweets, ${bookmarkCount} bookmarks`);

  } catch (error) {
    logger.error('Extraction failed:', error);
    process.exit(1);
  } finally {
    await browserManager.close();
  }
}

// Run main program
main().catch((error) => {
  logger.error('Uncaught error:', error);
  process.exit(1);
});
