import Datastore from 'nedb-promises';
import path from 'path';
import fs from 'fs';
import type {
  TweetRecord,
  BookmarkRecord,
  BookmarksPagePayload,
  BookmarkWithTweet,
  StatsResponse,
  ProgressMeta,
  UpsertResult,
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

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class DatabaseService {
  private tweetsDb: Datastore<TweetRecord>;
  private bookmarksDb: Datastore<BookmarkRecord>;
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
  }

  /**
   * Build BookmarkRecord from TweetRecord
   */
  private buildBookmarkFromTweet(tweet: TweetRecord, sortIndex?: string): BookmarkRecord {
    const nowIso = new Date().toISOString();
    const relatedTweetIds: string[] = [];

    if (tweet.relationships.replyToId) {
      relatedTweetIds.push(tweet.relationships.replyToId);
    }
    if (tweet.relationships.quotedTweetId) {
      relatedTweetIds.push(tweet.relationships.quotedTweetId);
    }

    const conversationThreadComplete = !tweet.relationships.isReply;
    const quotesComplete = !tweet.relationships.quotedTweetId;

    return {
      id: `bookmark_${tweet.id}`,
      tweetId: tweet.id,
      bookmarkedAt: nowIso,
      sortIndex,
      relatedTweetIds,
      isFullyExtracted: conversationThreadComplete && quotesComplete,
      extractionStatus: {
        mainTweet: true,
        quotedTweets: quotesComplete,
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

      // Build and upsert bookmark
      const sortIndex = payload.sortIndexByTweetId[tweet.id];
      const bookmark = this.buildBookmarkFromTweet(tweet, sortIndex);

      const existingBookmark = await this.bookmarksDb.findOne({ tweetId: tweet.id });
      if (existingBookmark) {
        duplicateBookmarks++;
        // Preserve original bookmarkedAt, update the rest
        bookmark.bookmarkedAt = existingBookmark.bookmarkedAt;
        await this.bookmarksDb.update({ tweetId: tweet.id }, bookmark);
      } else {
        insertedBookmarks++;
        await this.bookmarksDb.insert(bookmark);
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
    if (fs.existsSync(this.progressFile)) {
      fs.unlinkSync(this.progressFile);
    }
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
