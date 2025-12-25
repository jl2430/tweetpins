/**
 * GraphQL Response Parser
 *
 * Transforms X's GraphQL responses into the application's Tweet interface.
 * Handles both Bookmarks and TweetDetail response structures.
 */

import { createHash } from 'crypto';
import {
  Tweet,
  TweetResult,
  TweetWithVisibilityResults,
  TweetLegacy,
  UserCore,
  TimelineEntry,
  BookmarksResponse,
  TweetDetailResponse,
  ExtendedMediaEntity,
  ParsedTweetData,
} from '../types';

// ============================================================================
// Main Parsing Functions
// ============================================================================

/**
 * Parse tweets from a Bookmarks GraphQL response
 */
export function parseBookmarksResponse(response: BookmarksResponse): {
  tweets: Tweet[];
  cursor: string | null;
  sortIndexByTweetId: Record<string, string>;
} {
  const tweets: Tweet[] = [];
  let cursor: string | null = null;
  const sortIndexByTweetId: Record<string, string> = {};

  const instructions = response.data?.bookmark_timeline_v2?.timeline?.instructions;
  if (!instructions) {
    return { tweets, cursor, sortIndexByTweetId };
  }

  for (const instruction of instructions) {
    // Handle entries in TimelineAddEntries instruction
    if (instruction.entries) {
      for (const entry of instruction.entries) {
        // Check for cursor entries
        if (entry.content?.cursorType === 'Bottom' && entry.content?.value) {
          cursor = entry.content.value;
          continue;
        }

        // Parse tweet entries
        const tweet = parseTweetFromEntry(entry);
        if (tweet) {
          tweets.push(tweet);
          if (entry.sortIndex) {
            sortIndexByTweetId[tweet.id] = entry.sortIndex;
          }
        }
      }
    }

    // Handle single entry in TimelineAddToModule instruction
    if (instruction.entry) {
      // Cursor entries can appear here as well
      if (
        instruction.entry.content?.cursorType === 'Bottom' &&
        instruction.entry.content?.value
      ) {
        cursor = instruction.entry.content.value;
        continue;
      }

      const tweet = parseTweetFromEntry(instruction.entry);
      if (tweet) {
        tweets.push(tweet);
        if (instruction.entry.sortIndex) {
          sortIndexByTweetId[tweet.id] = instruction.entry.sortIndex;
        }
      }
    }
  }

  return { tweets, cursor, sortIndexByTweetId };
}

/**
 * Parse a tweet from a TweetDetail GraphQL response
 */
export function parseTweetDetailResponse(response: TweetDetailResponse): Tweet | null {
  // Try direct tweetResult path first
  if (response.data?.tweetResult?.result) {
    const result = response.data.tweetResult.result;
    // Handle tombstone (deleted/unavailable) tweets
    if (result.__typename === 'TweetTombstone') {
      return null;
    }
    return parseTweetResult(result as TweetResult | TweetWithVisibilityResults);
  }

  // Try threaded_conversation path
  if (response.data?.threaded_conversation_with_injections_v2?.instructions) {
    const instructions = response.data.threaded_conversation_with_injections_v2.instructions;
    for (const instruction of instructions) {
      if (instruction.entries) {
        for (const entry of instruction.entries) {
          // Look for the main tweet (not replies)
          if (entry.entryId?.startsWith('tweet-')) {
            const tweet = parseTweetFromEntry(entry);
            if (tweet) {
              return tweet;
            }
          }
        }
      }
    }
  }

  return null;
}

/**
 * Parse a tweet from a timeline entry
 */
export function parseTweetFromEntry(entry: TimelineEntry): Tweet | null {
  const itemContent = entry.content?.itemContent;
  if (!itemContent?.tweet_results?.result) {
    return null;
  }

  return parseTweetResult(itemContent.tweet_results.result);
}

/**
 * Parse a TweetResult (handles both regular and visibility-wrapped tweets)
 */
export function parseTweetResult(
  result: TweetResult | TweetWithVisibilityResults
): Tweet | null {
  // Handle TweetWithVisibilityResults wrapper
  if (result.__typename === 'TweetWithVisibilityResults') {
    const wrapped = result as TweetWithVisibilityResults;
    if (wrapped.tweet) {
      return parseTweetResult(wrapped.tweet);
    }
    return null;
  }

  // Handle TweetTombstone (deleted/unavailable tweets)
  if (result.__typename === 'TweetTombstone') {
    return null;
  }

  // Regular Tweet
  const tweetResult = result as TweetResult;
  if (!tweetResult.legacy || !tweetResult.core) {
    return null;
  }

  return transformToTweet(tweetResult);
}

// ============================================================================
// Transformation Functions
// ============================================================================

/**
 * Transform a TweetResult into the application's Tweet interface
 */
function transformToTweet(result: TweetResult): Tweet {
  const legacy = result.legacy!;
  const core = result.core!;
  const user = core.user_results?.result;

  // Extract quoted tweet ID if present
  let quotedTweetId: string | undefined;
  if (legacy.is_quote_status && result.quoted_status_result?.result) {
    const quotedResult = result.quoted_status_result.result;
    if (quotedResult.__typename !== 'TweetTombstone') {
      quotedTweetId = (quotedResult as TweetResult).rest_id;
    }
  }

  // Parse media
  const media = parseMedia(legacy);

  // Build the Tweet object
  const tweet: Tweet = {
    id: result.rest_id,
    url: `https://x.com/i/status/${result.rest_id}`,
    author: {
      // User data can be in user.core (new format) or user.legacy (old format)
      username: user?.core?.screen_name || user?.legacy?.screen_name || 'unknown',
      displayName: user?.core?.name || user?.legacy?.name || 'Unknown',
      avatarUrl: (user?.avatar?.image_url || user?.legacy?.profile_image_url_https)?.replace('_normal', '_400x400'),
      verified: user?.is_blue_verified || user?.legacy?.verified || false,
    },
    content: {
      text: extractFullText(result, legacy),
      html: undefined, // GraphQL responses don't include HTML
    },
    metadata: {
      createdAt: parseTwitterDate(legacy.created_at),
      likeCount: legacy.favorite_count || 0,
      retweetCount: legacy.retweet_count || 0,
      replyCount: legacy.reply_count || 0,
      viewCount: parseViewCount(result.views?.count || legacy.view_count),
      bookmarkCount: legacy.bookmark_count,
    },
    media,
    relationships: {
      isReply: !!legacy.in_reply_to_status_id_str,
      replyToId: legacy.in_reply_to_status_id_str,
      replyToUsername: legacy.in_reply_to_screen_name,
      quotedTweetId,
      conversationId: legacy.conversation_id_str,
    },
    extractedAt: new Date(),
    hash: '', // Will be computed below
  };

  // Compute hash for change detection
  tweet.hash = computeTweetHash(tweet);

  return tweet;
}

/**
 * Extract full text, handling note tweets (long tweets)
 */
function extractFullText(result: TweetResult, legacy: TweetLegacy): string {
  // Check for note tweet (long form content)
  if (result.note_tweet?.note_tweet_results?.result?.text) {
    return result.note_tweet.note_tweet_results.result.text;
  }
  return legacy.full_text;
}

/**
 * Parse media from tweet entities
 */
function parseMedia(
  legacy: TweetLegacy
): Array<{ type: 'photo' | 'video' | 'gif'; url: string; thumbnail?: string }> {
  const media: Array<{ type: 'photo' | 'video' | 'gif'; url: string; thumbnail?: string }> = [];

  // Use extended_entities for richer media info
  const mediaEntities =
    legacy.extended_entities?.media || legacy.entities?.media || [];

  for (const entity of mediaEntities) {
    const extendedEntity = entity as ExtendedMediaEntity;

    if (entity.type === 'photo') {
      media.push({
        type: 'photo',
        url: `${entity.media_url_https}?name=orig`,
        thumbnail: entity.media_url_https,
      });
    } else if (entity.type === 'video' || entity.type === 'animated_gif') {
      // Find the highest quality video variant
      const variants = extendedEntity.video_info?.variants || [];
      const videoVariants = variants.filter(v => v.content_type === 'video/mp4');
      const bestVariant = videoVariants.sort(
        (a, b) => (b.bitrate || 0) - (a.bitrate || 0)
      )[0];

      media.push({
        type: entity.type === 'animated_gif' ? 'gif' : 'video',
        url: bestVariant?.url || entity.media_url_https,
        thumbnail: entity.media_url_https,
      });
    }
  }

  return media;
}

/**
 * Parse X's date format into a Date object
 * Example: "Wed Dec 25 10:00:00 +0000 2024"
 */
function parseTwitterDate(dateStr: string): Date {
  try {
    return new Date(dateStr);
  } catch {
    return new Date();
  }
}

/**
 * Parse view count (can be a string with K/M suffix)
 */
function parseViewCount(viewCount: string | undefined): number | undefined {
  if (!viewCount) return undefined;

  const str = viewCount.toUpperCase();
  const match = str.match(/^(\d+\.?\d*)(K|M)?$/);
  if (!match) {
    // Try parsing as plain number
    const num = parseInt(viewCount, 10);
    return isNaN(num) ? undefined : num;
  }

  const num = parseFloat(match[1]);
  const suffix = match[2];

  if (suffix === 'K') return Math.round(num * 1000);
  if (suffix === 'M') return Math.round(num * 1000000);
  return Math.round(num);
}

/**
 * Compute MD5 hash for change detection
 */
function computeTweetHash(tweet: Tweet): string {
  const hashContent = JSON.stringify({
    text: tweet.content.text,
    likeCount: tweet.metadata.likeCount,
    retweetCount: tweet.metadata.retweetCount,
    replyCount: tweet.metadata.replyCount,
  });
  return createHash('md5').update(hashContent).digest('hex');
}

// ============================================================================
// Quoted Tweet Extraction
// ============================================================================

/**
 * Extract quoted tweets from a TweetResult (recursively)
 */
export function extractQuotedTweets(
  result: TweetResult,
  visited: Set<string> = new Set(),
  depth: number = 0,
  maxDepth: number = 3
): Tweet[] {
  const quotes: Tweet[] = [];

  if (depth >= maxDepth) {
    return quotes;
  }

  // Check if this tweet has a quoted tweet
  if (!result.quoted_status_result?.result) {
    return quotes;
  }

  const quotedResult = result.quoted_status_result.result;

  // Handle wrapped tweets
  let actualResult: TweetResult | null = null;
  if (quotedResult.__typename === 'TweetWithVisibilityResults') {
    const wrapped = quotedResult as unknown as TweetWithVisibilityResults;
    actualResult = wrapped.tweet as TweetResult;
  } else if (quotedResult.__typename === 'Tweet') {
    actualResult = quotedResult as TweetResult;
  }

  if (!actualResult || !actualResult.rest_id) {
    return quotes;
  }

  // Prevent cycles
  if (visited.has(actualResult.rest_id)) {
    return quotes;
  }
  visited.add(actualResult.rest_id);

  // Parse the quoted tweet
  const quotedTweet = parseTweetResult(actualResult);
  if (quotedTweet) {
    quotes.push(quotedTweet);

    // Recursively extract nested quotes
    const nestedQuotes = extractQuotedTweets(actualResult, visited, depth + 1, maxDepth);
    quotes.push(...nestedQuotes);
  }

  return quotes;
}

/**
 * Extract all tweets from a Bookmarks response (main tweets + quoted tweets)
 */
export function extractAllTweetsFromBookmarks(
  response: BookmarksResponse,
  maxQuoteDepth: number = 3
): {
  mainTweets: Tweet[];
  quotedTweets: Tweet[];
  cursor: string | null;
  sortIndexByTweetId: Record<string, string>;
} {
  const { tweets: mainTweets, cursor, sortIndexByTweetId } = parseBookmarksResponse(response);
  const quotedTweets: Tweet[] = [];
  const visited = new Set<string>();

  // Mark all main tweets as visited
  for (const tweet of mainTweets) {
    visited.add(tweet.id);
  }

  // Extract quoted tweets from the raw response
  const instructions = response.data?.bookmark_timeline_v2?.timeline?.instructions;
  if (instructions) {
    for (const instruction of instructions) {
      if (instruction.entries) {
        for (const entry of instruction.entries) {
          const itemContent = entry.content?.itemContent;
          if (itemContent?.tweet_results?.result) {
            const result = itemContent.tweet_results.result;
            if (result.__typename === 'Tweet' || result.__typename === 'TweetWithVisibilityResults') {
              const tweetResult =
                result.__typename === 'TweetWithVisibilityResults'
                  ? (result as unknown as TweetWithVisibilityResults).tweet
                  : result;

              const quotes = extractQuotedTweets(
                tweetResult as TweetResult,
                visited,
                0,
                maxQuoteDepth
              );
              quotedTweets.push(...quotes);
            }
          }
        }
      }
    }
  }

  return { mainTweets, quotedTweets, cursor, sortIndexByTweetId };
}
