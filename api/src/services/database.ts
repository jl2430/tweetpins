import Datastore from 'nedb-promises';
import path from 'path';
import type { Tweet, Bookmark, BookmarkWithTweet, BookmarkDetail, StatsResponse } from '@x-bookmark/shared';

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

/**
 * Escape special regex characters to prevent ReDoS attacks
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class DatabaseService {
  private tweetsDb: Datastore<Tweet>;
  private bookmarksDb: Datastore<Bookmark>;

  constructor(dataDir: string = '../data') {
    this.tweetsDb = Datastore.create({
      filename: path.join(dataDir, 'tweets.db'),
      autoload: true,
    });

    this.bookmarksDb = Datastore.create({
      filename: path.join(dataDir, 'bookmarks.db'),
      autoload: true,
    });
  }

  private async buildBookmarkDetail(bookmark: Bookmark): Promise<BookmarkDetail | null> {
    const mainTweet = await this.tweetsDb.findOne({ id: bookmark.tweetId });
    if (!mainTweet) {
      return null;
    }

    // Get reply-to tweet (parent) if this is a reply
    let replyToTweet: Tweet | undefined;
    if (mainTweet.relationships.isReply && mainTweet.relationships.replyToId) {
      const parentTweet = await this.tweetsDb.findOne({
        id: mainTweet.relationships.replyToId,
      });
      if (parentTweet) {
        replyToTweet = parentTweet;
      }
    }

    // Get quoted tweet chain (separate section in UI)
    const quotedTweets = await this.getQuotedChain(mainTweet);
    const excludedThreadTweetIds = new Set(quotedTweets.map(t => t.id));
    if (replyToTweet) {
      excludedThreadTweetIds.add(replyToTweet.id);
    }

    // Get thread tweets (exclude quoted tweets + replyToTweet to avoid duplicates)
    const threadTweetIds = (bookmark.relatedTweetIds || []).filter(
      id => !excludedThreadTweetIds.has(id)
    );
    const threadTweets = await this.getThreadTweets(threadTweetIds);

    return {
      bookmark,
      mainTweet,
      replyToTweet,
      quotedTweets,
      threadTweets,
    };
  }

  /**
   * Get bookmarks with their main tweets
   * Supports search filtering, sorting, and pagination
   */
  async getBookmarks(options: {
    search?: string;
    limit?: number;
    offset?: number;
    sortBy?: 'bookmarkedAt' | 'createdAt';
    sortOrder?: 'asc' | 'desc';
  } = {}): Promise<{ data: BookmarkWithTweet[]; total: number }> {
    // Get all bookmarks
    const bookmarks = await this.bookmarksDb.find({});

    // Get all tweets for these bookmarks
    const tweetIds = bookmarks.map(b => b.tweetId);
    let tweets = await this.tweetsDb.find({ id: { $in: tweetIds } });

    // Apply search filter if provided (escape regex to prevent ReDoS)
    if (options.search && options.search.trim()) {
      const escapedSearch = escapeRegex(options.search.trim());
      const searchRegex = new RegExp(escapedSearch, 'i');
      tweets = tweets.filter(tweet =>
        searchRegex.test(tweet.content.text) ||
        searchRegex.test(tweet.author.username) ||
        searchRegex.test(tweet.author.displayName)
      );
    }

    // Combine bookmarks with their main tweets
    const results: BookmarkWithTweet[] = tweets
      .map(tweet => {
        const bookmark = bookmarks.find(b => b.tweetId === tweet.id);
        if (!bookmark) return null;
        return { bookmark, mainTweet: tweet };
      })
      .filter((item): item is BookmarkWithTweet => item !== null);

    // Sort by bookmark date or tweet date
    const sortByField = options.sortBy || 'bookmarkedAt';
    const sortMultiplier = options.sortOrder === 'asc' ? 1 : -1;

    results.sort((a, b) => {
      if (sortByField === 'bookmarkedAt') {
        const aSortIndex = parseNumericStringToBigInt(a.bookmark.sortIndex);
        const bSortIndex = parseNumericStringToBigInt(b.bookmark.sortIndex);

        // Primary sort: timeline sortIndex (matches X bookmarks ordering).
        if (aSortIndex !== null || bSortIndex !== null) {
          if (aSortIndex === null) return 1;
          if (bSortIndex === null) return -1;

          const sortIndexDiff = compareBigInt(aSortIndex, bSortIndex);
          if (sortIndexDiff !== 0) {
            return sortMultiplier * sortIndexDiff;
          }
        }

        // Fallback: bookmarkedAt (best-effort only; not always the real saved time)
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

      // Final tie-breaker: tweetId (deterministic)
      const aTweetId = parseNumericStringToBigInt(a.bookmark.tweetId);
      const bTweetId = parseNumericStringToBigInt(b.bookmark.tweetId);
      if (aTweetId !== null && bTweetId !== null) {
        return sortMultiplier * compareBigInt(aTweetId, bTweetId);
      }

      return sortMultiplier * a.bookmark.tweetId.localeCompare(b.bookmark.tweetId);
    });

    // Store total count before pagination
    const total = results.length;

    // Apply offset and limit for pagination
    const offset = options.offset ?? 0;
    const limit = options.limit ?? total;
    const paginatedResults = results.slice(offset, offset + limit);

    return { data: paginatedResults, total };
  }

  /**
   * Get bookmark detail with all related tweets
   */
  async getBookmarkDetail(bookmarkId: string): Promise<BookmarkDetail | null> {
    const bookmark = await this.bookmarksDb.findOne({ id: bookmarkId });
    if (!bookmark) {
      return null;
    }

    return await this.buildBookmarkDetail(bookmark);
  }

  /**
   * Get bookmark detail by tweetId (more convenient for UI routing)
   */
  async getBookmarkDetailByTweetId(tweetId: string): Promise<BookmarkDetail | null> {
    const bookmark = await this.bookmarksDb.findOne({ tweetId });
    if (!bookmark) {
      return null;
    }

    return await this.buildBookmarkDetail(bookmark);
  }

  /**
   * Recursively get quoted tweet chain
   */
  private async getQuotedChain(tweet: Tweet, depth: number = 0, visited: Set<string> = new Set()): Promise<Tweet[]> {
    // Prevent infinite loops
    if (depth >= 3 || !tweet.relationships.quotedTweetId || visited.has(tweet.id)) {
      return [];
    }

    visited.add(tweet.id);

    const quotedTweet = await this.tweetsDb.findOne({
      id: tweet.relationships.quotedTweetId
    });

    if (!quotedTweet) {
      return [];
    }

    const chain = await this.getQuotedChain(quotedTweet, depth + 1, visited);
    return [quotedTweet, ...chain];
  }

  /**
   * Get thread tweets by IDs
   */
  private async getThreadTweets(tweetIds: string[]): Promise<Tweet[]> {
    if (!tweetIds || tweetIds.length === 0) {
      return [];
    }

    const tweets = await this.tweetsDb.find({ id: { $in: tweetIds } });

    // Sort by creation date
    return tweets.sort((a, b) =>
      new Date(a.metadata.createdAt).getTime() -
      new Date(b.metadata.createdAt).getTime()
    );
  }

  /**
   * Get single tweet by ID
   */
  async getTweet(tweetId: string): Promise<Tweet | null> {
    return this.tweetsDb.findOne({ id: tweetId });
  }

  /**
   * Get statistics
   */
  async getStats(): Promise<StatsResponse> {
    const totalBookmarks = await this.bookmarksDb.count({});
    const totalTweets = await this.tweetsDb.count({});

    // Get unique authors
    const tweets = await this.tweetsDb.find({});
    const uniqueAuthors = new Set(tweets.map(t => t.author.username));

    return {
      totalBookmarks,
      totalTweets,
      totalAuthors: uniqueAuthors.size,
    };
  }

  /**
   * Close database connections
   */
  async close(): Promise<void> {
    // NeDB doesn't have an explicit close method
    // This is here for future compatibility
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
