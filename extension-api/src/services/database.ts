import Datastore from 'nedb-promises';
import path from 'path';
import fs from 'fs';
import type {
  TweetRecord,
  BookmarkRecord,
  BookmarksPagePayload,
  BookmarkWithTweet,
  BookmarkDetailResponse,
  StatsResponse,
  ProgressMeta,
  UpsertResult,
  ParentQueueEntry,
  ParentResultPayload,
} from '../types';

function parseNumericStringToBigInt(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return null;
  }
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function compareBigInt(a: bigint, b: bigint): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// Twitter Snowflake epoch: 2010-11-04 01:42:54.657 UTC
const TWITTER_EPOCH = 1288834974657n;

function snowflakeToDate(snowflake: string): Date | null {
  try {
    const id = BigInt(snowflake);
    const timestamp = Number((id >> 22n) + TWITTER_EPOCH);
    return new Date(timestamp);
  } catch {
    return null;
  }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class DatabaseService {
  private tweetsDb: Datastore<TweetRecord>;
  private bookmarksDb: Datastore<BookmarkRecord>;
  private parentQueueDb: Datastore<ParentQueueEntry>;
  private dataDir: string;
  private progressFile: string;

  constructor(dataDir: string = '../extension-data') {
    this.dataDir = path.resolve(__dirname, '../../', dataDir);
    this.progressFile = path.join(this.dataDir, 'progress.json');

    // Ensure data directory exists
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }

    this.tweetsDb = Datastore.create({
      filename: path.join(this.dataDir, 'tweets.db'),
      autoload: true,
    });

    this.bookmarksDb = Datastore.create({
      filename: path.join(this.dataDir, 'bookmarks.db'),
      autoload: true,
    });

    this.parentQueueDb = Datastore.create({
      filename: path.join(this.dataDir, 'parent-queue.db'),
      autoload: true,
    });
  }

  /**
   * Build BookmarkRecord from TweetRecord
   * Matches main program: src/parsers/tweetParser.ts:16-52
   * Note: replyToId is NOT added in Phase 1 - it's added in Phase 2 after successful parent fetch
   */
  private buildBookmarkFromTweet(
    tweet: TweetRecord,
    sortIndex?: string,
    extractedQuotedTweetIds?: Set<string>,
  ): BookmarkRecord {
    // Calculate bookmarkedAt from sortIndex (Snowflake ID) if available
    const bookmarkedAt = sortIndex
      ? (snowflakeToDate(sortIndex)?.toISOString() || new Date().toISOString())
      : new Date().toISOString();
    const nowIso = new Date().toISOString();
    const relatedTweetIds: string[] = [];

    // Phase 1: Only add quotedTweetId to relatedTweetIds
    // replyToId is added in Phase 2 by processParentResult after successful fetch
    // Matches main program: src/parsers/tweetParser.ts:26-33
    if (tweet.relationships.quotedTweetId) {
      relatedTweetIds.push(tweet.relationships.quotedTweetId);
    }

    const conversationThreadComplete = !tweet.relationships.isReply;
    // Check if quoted tweet was successfully extracted
    const hasQuotedTweet = Boolean(tweet.relationships.quotedTweetId);
    const quotedTweetExtracted = hasQuotedTweet
      ? extractedQuotedTweetIds?.has(tweet.relationships.quotedTweetId!) ?? false
      : true;

    return {
      id: `bookmark_${tweet.id}`,
      tweetId: tweet.id,
      bookmarkedAt,
      sortIndex,
      relatedTweetIds,
      isFullyExtracted: conversationThreadComplete && quotedTweetExtracted,
      extractionStatus: {
        mainTweet: true,
        quotedTweets: quotedTweetExtracted,
        conversationThread: conversationThreadComplete,
      },
      lastUpdated: nowIso,
    };
  }

  /**
   * Upsert a page of bookmarks from extension
   */
  async upsertPage(payload: BookmarksPagePayload): Promise<UpsertResult> {
    let insertedTweets = 0;
    let insertedBookmarks = 0;
    let duplicateTweets = 0;
    let duplicateBookmarks = 0;

    // Build set of extracted quoted tweet IDs
    const extractedQuotedTweetIds = new Set<string>();
    for (const qt of payload.quotedTweets || []) {
      extractedQuotedTweetIds.add(qt.id);
    }

    // Store quoted tweets first (not as bookmarks, just as tweets)
    for (const quotedTweet of payload.quotedTweets || []) {
      const existingTweet = await this.tweetsDb.findOne({ id: quotedTweet.id });
      if (existingTweet) {
        await this.tweetsDb.update({ id: quotedTweet.id }, quotedTweet);
      } else {
        insertedTweets++;
        await this.tweetsDb.insert(quotedTweet);
      }
    }

    // Store main tweets and bookmarks
    for (const tweet of payload.tweets) {
      // Check if tweet exists
      const existingTweet = await this.tweetsDb.findOne({ id: tweet.id });
      if (existingTweet) {
        duplicateTweets++;
        await this.tweetsDb.update({ id: tweet.id }, tweet);
      } else {
        insertedTweets++;
        await this.tweetsDb.insert(tweet);
      }

      // Build and upsert bookmark with extracted quoted tweet info
      const sortIndex = payload.sortIndexByTweetId[tweet.id];
      const bookmark = this.buildBookmarkFromTweet(tweet, sortIndex, extractedQuotedTweetIds);

      const existingBookmark = await this.bookmarksDb.findOne({ tweetId: tweet.id });
      if (existingBookmark) {
        duplicateBookmarks++;
        // Merge (never regress) to avoid wiping Phase 2 parent/thread state on reruns.
        // Matches main program merge behavior: src/index.ts:286-317
        const relatedTweetIds = Array.from(
          new Set([...(existingBookmark.relatedTweetIds || []), ...(bookmark.relatedTweetIds || [])]),
        );

        const extractionStatus = {
          mainTweet:
            Boolean(existingBookmark.extractionStatus?.mainTweet) ||
            Boolean(bookmark.extractionStatus?.mainTweet),
          quotedTweets:
            Boolean(existingBookmark.extractionStatus?.quotedTweets) ||
            Boolean(bookmark.extractionStatus?.quotedTweets),
          conversationThread:
            Boolean(existingBookmark.extractionStatus?.conversationThread) ||
            Boolean(bookmark.extractionStatus?.conversationThread),
        };

        await this.bookmarksDb.update(
          { tweetId: tweet.id },
          {
            ...existingBookmark,
            bookmarkedAt: existingBookmark.bookmarkedAt,
            sortIndex: sortIndex || existingBookmark.sortIndex,
            relatedTweetIds,
            extractionStatus,
            isFullyExtracted:
              extractionStatus.mainTweet &&
              extractionStatus.quotedTweets &&
              extractionStatus.conversationThread,
            lastUpdated: bookmark.lastUpdated,
            errors: existingBookmark.errors,
          },
        );
      } else {
        insertedBookmarks++;
        await this.bookmarksDb.insert(bookmark);
      }

      // Auto-add parent tweet to queue if this is a reply
      if (tweet.relationships.isReply && tweet.relationships.replyToId) {
        // Check if parent already exists in tweets db
        const parentExists = await this.tweetsDb.findOne({
          id: tweet.relationships.replyToId,
        });
        if (!parentExists) {
          await this.addParentToQueue(tweet.relationships.replyToId, tweet.id);
        }
      }
    }

    return {
      inserted: { tweets: insertedTweets, bookmarks: insertedBookmarks },
      duplicates: { tweets: duplicateTweets, bookmarks: duplicateBookmarks },
    };
  }

  /**
   * Get/set progress
   */
  async getProgress(): Promise<ProgressMeta> {
    try {
      if (fs.existsSync(this.progressFile)) {
        const content = fs.readFileSync(this.progressFile, 'utf-8');
        return JSON.parse(content);
      }
    } catch {
      // Ignore errors
    }
    return {
      running: false,
      state: 'idle',
      lastCursor: null,
      pages: 0,
      updatedAt: null,
    };
  }

  async updateProgress(update: Partial<ProgressMeta>): Promise<void> {
    const current = await this.getProgress();
    const updated: ProgressMeta = {
      ...current,
      ...update,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(this.progressFile, JSON.stringify(updated, null, 2));
  }

  /**
   * Get bookmarks with their main tweets
   */
  async getBookmarks(options: {
    search?: string;
    limit?: number;
    offset?: number;
    sortBy?: 'bookmarkedAt' | 'createdAt';
    sortOrder?: 'asc' | 'desc';
  } = {}): Promise<{ data: BookmarkWithTweet[]; total: number }> {
    const bookmarks = await this.bookmarksDb.find({});
    const tweetIds = bookmarks.map(b => b.tweetId);
    let tweets = await this.tweetsDb.find({ id: { $in: tweetIds } });

    // Apply search filter
    if (options.search && options.search.trim()) {
      const escapedSearch = escapeRegex(options.search.trim());
      const searchRegex = new RegExp(escapedSearch, 'i');
      tweets = tweets.filter(tweet =>
        searchRegex.test(tweet.content.text) ||
        searchRegex.test(tweet.author.username) ||
        searchRegex.test(tweet.author.displayName)
      );
    }

    // Combine bookmarks with tweets
    const results: BookmarkWithTweet[] = tweets
      .map(tweet => {
        const bookmark = bookmarks.find(b => b.tweetId === tweet.id);
        if (!bookmark) return null;
        return { bookmark, mainTweet: tweet };
      })
      .filter((item): item is BookmarkWithTweet => item !== null);

    // Sort
    const sortByField = options.sortBy || 'bookmarkedAt';
    const sortMultiplier = options.sortOrder === 'asc' ? 1 : -1;

    results.sort((a, b) => {
      if (sortByField === 'bookmarkedAt') {
        const aSortIndex = parseNumericStringToBigInt(a.bookmark.sortIndex);
        const bSortIndex = parseNumericStringToBigInt(b.bookmark.sortIndex);

        if (aSortIndex !== null || bSortIndex !== null) {
          if (aSortIndex === null) return 1;
          if (bSortIndex === null) return -1;
          const sortIndexDiff = compareBigInt(aSortIndex, bSortIndex);
          if (sortIndexDiff !== 0) {
            return sortMultiplier * sortIndexDiff;
          }
        }

        const aDate = new Date(a.bookmark.bookmarkedAt);
        const bDate = new Date(b.bookmark.bookmarkedAt);
        const timeDiff = aDate.getTime() - bDate.getTime();
        if (timeDiff !== 0) {
          return sortMultiplier * timeDiff;
        }
      } else {
        const aDate = new Date(a.mainTweet.metadata.createdAt);
        const bDate = new Date(b.mainTweet.metadata.createdAt);
        const timeDiff = aDate.getTime() - bDate.getTime();
        if (timeDiff !== 0) {
          return sortMultiplier * timeDiff;
        }
      }

      // Tie-breaker
      const aTweetId = parseNumericStringToBigInt(a.bookmark.tweetId);
      const bTweetId = parseNumericStringToBigInt(b.bookmark.tweetId);
      if (aTweetId !== null && bTweetId !== null) {
        return sortMultiplier * compareBigInt(aTweetId, bTweetId);
      }
      return sortMultiplier * a.bookmark.tweetId.localeCompare(b.bookmark.tweetId);
    });

    const total = results.length;
    const offset = options.offset ?? 0;
    const limit = options.limit ?? total;
    const paginatedResults = results.slice(offset, offset + limit);

    return { data: paginatedResults, total };
  }

  /**
   * Get single tweet by ID
   */
  async getTweet(tweetId: string): Promise<TweetRecord | null> {
    return this.tweetsDb.findOne({ id: tweetId });
  }

  /**
   * Get all bookmark tweet IDs for incremental early stop
   * Matches main program: src/index.ts:492 - progress.getProcessedBookmarkIds()
   */
  async getAllBookmarkTweetIds(): Promise<string[]> {
    const bookmarks = await this.bookmarksDb.find({});
    return bookmarks.map(b => b.tweetId);
  }

  /**
   * Recursively get quoted tweet chain (max depth 3)
   * Matches main program: api/src/services/database.ts:183-201
   */
  private async getQuotedChain(
    tweet: TweetRecord,
    depth: number = 0,
    visited: Set<string> = new Set(),
  ): Promise<TweetRecord[]> {
    if (depth >= 3 || !tweet.relationships.quotedTweetId || visited.has(tweet.id)) {
      return [];
    }

    visited.add(tweet.id);

    const quotedTweet = await this.tweetsDb.findOne({
      id: tweet.relationships.quotedTweetId,
    });

    if (!quotedTweet) {
      return [];
    }

    const chain = await this.getQuotedChain(quotedTweet, depth + 1, visited);
    return [quotedTweet, ...chain];
  }

  /**
   * Get bookmark with full details (main tweet + quoted tweets + thread tweets)
   * Matches main program: api/src/services/database.ts:143-178
   */
  async getBookmarkDetail(tweetId: string): Promise<BookmarkDetailResponse | null> {
    // Find the bookmark
    const bookmark = await this.bookmarksDb.findOne({ tweetId });
    if (!bookmark) {
      return null;
    }

    // Get the main tweet
    const mainTweet = await this.tweetsDb.findOne({ id: tweetId });
    if (!mainTweet) {
      return null;
    }

    // Get replyToTweet (single parent tweet for replies)
    // Matches main program: api/src/services/database.ts:155-163
    let replyToTweet: TweetRecord | undefined;
    if (mainTweet.relationships.isReply && mainTweet.relationships.replyToId) {
      const parentTweet = await this.tweetsDb.findOne({
        id: mainTweet.relationships.replyToId,
      });
      if (parentTweet) {
        replyToTweet = parentTweet;
      }
    }

    // Get recursive quoted chain (max 3 levels)
    const quotedTweets = await this.getQuotedChain(mainTweet);

    // Get thread tweets from relatedTweetIds (excluding quoted tweets)
    const excludedThreadTweetIds = new Set<string>(quotedTweets.map(t => t.id));
    if (replyToTweet) {
      excludedThreadTweetIds.add(replyToTweet.id);
    }

    const threadTweets: TweetRecord[] = [];
    for (const relatedId of bookmark.relatedTweetIds || []) {
      // Skip if it's a quoted tweet or replyToTweet (already returned separately)
      if (excludedThreadTweetIds.has(relatedId)) continue;

      const relatedTweet = await this.tweetsDb.findOne({ id: relatedId });
      if (relatedTweet) {
        threadTweets.push(relatedTweet);
      }
    }

    return {
      bookmark,
      mainTweet,
      replyToTweet,
      quotedTweets,
      threadTweets,
    };
  }

  /**
   * Get statistics
   */
  async getStats(): Promise<StatsResponse> {
    const totalBookmarks = await this.bookmarksDb.count({});
    const totalTweets = await this.tweetsDb.count({});

    const tweets = await this.tweetsDb.find({});
    const uniqueAuthors = new Set(tweets.map(t => t.author.username));

    const extractionState = await this.getProgress();

    return {
      totalBookmarks,
      totalTweets,
      totalAuthors: uniqueAuthors.size,
      extractionState,
    };
  }

  /**
   * Clear all data
   */
  async clearAll(): Promise<void> {
    await this.tweetsDb.remove({}, { multi: true });
    await this.bookmarksDb.remove({}, { multi: true });
    await this.parentQueueDb.remove({}, { multi: true });
    if (fs.existsSync(this.progressFile)) {
      fs.unlinkSync(this.progressFile);
    }
  }

  // ==================== Parent Queue Methods ====================

  /**
   * Add a parent tweet ID to the queue
   */
  async addParentToQueue(
    parentId: string,
    childTweetId: string,
    options: { requeueFailed?: boolean } = {},
  ): Promise<void> {
    const existing = await this.parentQueueDb.findOne({ parentId });
    if (existing) {
      const shouldAddChild = !existing.childTweetIds.includes(childTweetId);
      const shouldRequeueFailed =
        existing.status === 'failed' && (shouldAddChild || options.requeueFailed);

      if (!shouldAddChild && !shouldRequeueFailed) {
        return;
      }

      const update: Record<string, unknown> = {};

      if (shouldAddChild) {
        update.$push = { childTweetIds: childTweetId };
      }

      if (shouldRequeueFailed) {
        update.$set = { status: 'pending' };
        update.$unset = { error: true, fetchedAt: true };
      }

      await this.parentQueueDb.update({ parentId }, update);
    } else {
      await this.parentQueueDb.insert({
        parentId,
        status: 'pending',
        childTweetIds: [childTweetId],
      });
    }
  }

  /**
   * Get pending parent IDs from the queue
   */
  async getPendingParents(limit: number = 10): Promise<ParentQueueEntry[]> {
    return this.parentQueueDb.find({ status: 'pending' }).limit(limit);
  }

  /**
   * Get parent queue statistics
   */
  async getParentQueueStats(): Promise<{
    pending: number;
    fetched: number;
    failed: number;
  }> {
    const pending = await this.parentQueueDb.count({ status: 'pending' });
    const fetched = await this.parentQueueDb.count({ status: 'fetched' });
    const failed = await this.parentQueueDb.count({ status: 'failed' });
    return { pending, fetched, failed };
  }

  /**
   * Process a parent tweet result
   */
  async processParentResult(payload: ParentResultPayload): Promise<void> {
    const { parentId, tweet, error } = payload;
    const nowIso = new Date().toISOString();

    // Get the queue entry to find child tweet IDs
    const entry = await this.parentQueueDb.findOne({ parentId });
    if (!entry) {
      console.warn(`Parent queue entry not found for ${parentId}`);
      return;
    }

    if (tweet) {
      // Store the parent tweet
      const existingTweet = await this.tweetsDb.findOne({ id: tweet.id });
      if (!existingTweet) {
        await this.tweetsDb.insert(tweet);
      } else {
        await this.tweetsDb.update({ id: tweet.id }, tweet);
      }

      // Update all child bookmarks
      for (const childTweetId of entry.childTweetIds) {
        const bookmark = await this.bookmarksDb.findOne({ tweetId: childTweetId });
        if (bookmark) {
          // Add parent to related tweets if not already there
          const relatedTweetIds = bookmark.relatedTweetIds || [];
          if (!relatedTweetIds.includes(parentId)) {
            relatedTweetIds.push(parentId);
          }

          await this.bookmarksDb.update(
            { tweetId: childTweetId },
            {
              $set: {
                relatedTweetIds,
                'extractionStatus.conversationThread': true,
                isFullyExtracted:
                  bookmark.extractionStatus.quotedTweets && true,
                lastUpdated: nowIso,
              },
            },
          );
        }
      }

      // Mark queue entry as fetched
      await this.parentQueueDb.update(
        { parentId },
        { $set: { status: 'fetched', fetchedAt: nowIso } },
      );
    } else {
      // Mark as failed
      await this.parentQueueDb.update(
        { parentId },
        { $set: { status: 'failed', error: error || 'Unknown error', fetchedAt: nowIso } },
      );

      // Update child bookmarks with error
      // Matches main program: src/parsers/tweetParser.ts:70-74
      // Failed = keep conversationThread false, record error, mark isFullyExtracted false
      for (const childTweetId of entry.childTweetIds) {
        const bookmark = await this.bookmarksDb.findOne({ tweetId: childTweetId });
        if (bookmark) {
          const errors = bookmark.errors || [];
          errors.push(`Parent tweet ${parentId}: ${error || 'unavailable'}`);
          await this.bookmarksDb.update(
            { tweetId: childTweetId },
            {
              $set: {
                errors,
                isFullyExtracted: false,
                // conversationThread remains false (not set to true)
                lastUpdated: nowIso,
              },
            },
          );
        }
      }
    }
  }

  /**
   * Build parent queue from existing bookmarks (for initial population)
   */
  async buildParentQueueFromBookmarks(): Promise<number> {
    const bookmarks = await this.bookmarksDb.find({
      'extractionStatus.conversationThread': false,
    });

    let added = 0;
    for (const bookmark of bookmarks) {
      const tweet = await this.tweetsDb.findOne({ id: bookmark.tweetId });
      if (tweet?.relationships.replyToId) {
        // Check if parent already fetched
        const parentExists = await this.tweetsDb.findOne({
          id: tweet.relationships.replyToId,
        });
        if (!parentExists) {
          await this.addParentToQueue(
            tweet.relationships.replyToId,
            bookmark.tweetId,
            { requeueFailed: true },
          );
          added++;
        }
      }
    }
    return added;
  }
}

// Singleton instance
let dbInstance: DatabaseService | null = null;

export function getDatabase(): DatabaseService {
  if (!dbInstance) {
    dbInstance = new DatabaseService();
  }
  return dbInstance;
}
