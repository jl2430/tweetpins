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
  stats: Statistics
): Promise<void> {
  logger.info('\n========================================');
  logger.info('  Phase 1: Extracting Bookmarks');
  logger.info('========================================\n');

  const startCursor = progress.getLastCursor();
  if (startCursor) {
    logger.info(`Resuming from cursor: ${startCursor.slice(0, 20)}...`);
  }

  try {
    for await (const batch of bookmarksInterceptor.extractBookmarks(
      config.scraping.limit,
      startCursor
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

        const bookmark: Bookmark = existingBookmark
          ? {
              ...existingBookmark,
              bookmarkedAt: incomingBookmark.bookmarkedAt,
              sortIndex: sortIndex || existingBookmark.sortIndex,
              relatedTweetIds: mergedRelatedTweetIds,
              extractionStatus: {
                mainTweet: existingBookmark.extractionStatus.mainTweet || incomingBookmark.extractionStatus.mainTweet,
                quotedTweets: existingBookmark.extractionStatus.quotedTweets || incomingBookmark.extractionStatus.quotedTweets,
                conversationThread:
                  existingBookmark.extractionStatus.conversationThread || incomingBookmark.extractionStatus.conversationThread,
              },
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
  stats: Statistics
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

  let processed = 0;

  while (parentQueue.hasUnfetched()) {
    const parentId = parentQueue.getNextUnfetched();
    if (!parentId) break;

    processed++;
    logger.info(`  [${processed}/${queueStats.pending}] Fetching parent: ${parentId}`);

    try {
      const result = await tweetDetailInterceptor.extractTweet(parentId);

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

  // Mark as complete
  progress.setPhase('completed');
  await progress.save();

  const finalStats = parentQueue.getStats();
  logger.info(`\nPhase 2 complete: ${finalStats.fetched} fetched, ${finalStats.failed} failed`);
}

// ============================================================================
// Main Entry Point
// ============================================================================

async function main() {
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

    // 1. Load progress tracker
    const progress = await ProgressTracker.load(config);
    progress.logSummary();

    // 2. Initialize database
    await db.init();

    // 3. Connect to browser
    const { page } = await browserManager.connect();

    // 4. Create parent queue from progress
    const parentQueue = new ParentTweetQueue(progress.getQueueData());

    // 5. Create interceptors
    const bookmarksInterceptor = new BookmarksInterceptor(page, config);
    const tweetDetailInterceptor = new TweetDetailInterceptor(page, config);

    // 6. Execute phases based on progress state
    const currentPhase = progress.getPhase();

    if (currentPhase === 'completed') {
      logger.info('Previous extraction was completed. Starting fresh...');
      await progress.clear();
      parentQueue.clear();
    }

    if (currentPhase === 'bookmarks' || currentPhase === 'completed') {
      // Phase 1: Extract bookmarks
      await extractBookmarksPhase(
        bookmarksInterceptor,
        parentQueue,
        db,
        progress,
        stats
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
      stats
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
