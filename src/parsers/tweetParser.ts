/**
 * Tweet Parser Utilities
 *
 * Additional parsing utilities for tweet data processing.
 */

import { Tweet, Bookmark } from '../types';

// ============================================================================
// Bookmark Building
// ============================================================================

/**
 * Build a Bookmark record from a main tweet and its related data
 */
export function buildBookmarkRecord(
  mainTweet: Tweet,
  quotedTweets: Tweet[] = [],
  parentTweet: Tweet | null = null,
  options: { bookmarkedAt?: Date; sortIndex?: string } = {}
): Bookmark {
  const relatedTweetIds: string[] = [];

  // Add parent tweet ID if this is a reply
  if (parentTweet) {
    relatedTweetIds.push(parentTweet.id);
  }

  // Add quoted tweet IDs
  for (const qt of quotedTweets) {
    if (!relatedTweetIds.includes(qt.id)) {
      relatedTweetIds.push(qt.id);
    }
  }

  const bookmarkedAt = options.bookmarkedAt || new Date();
  const quotedTweetsComplete =
    quotedTweets.length > 0 || !mainTweet.relationships.quotedTweetId;
  const conversationThreadComplete =
    !mainTweet.relationships.isReply || !!parentTweet;

  return {
    id: `bookmark_${mainTweet.id}`,
    tweetId: mainTweet.id,
    bookmarkedAt,
    sortIndex: options.sortIndex,
    relatedTweetIds,
    isFullyExtracted: quotedTweetsComplete && conversationThreadComplete,
    extractionStatus: {
      mainTweet: true,
      quotedTweets: quotedTweetsComplete,
      conversationThread: conversationThreadComplete,
    },
    lastUpdated: new Date(),
    errors: undefined,
  };
}

/**
 * Update a bookmark with parent tweet context
 */
export function updateBookmarkWithParent(
  bookmark: Bookmark,
  parentTweet: Tweet | null,
  error?: string
): Bookmark {
  const updatedBookmark = { ...bookmark };

  if (parentTweet) {
    if (!updatedBookmark.relatedTweetIds.includes(parentTweet.id)) {
      updatedBookmark.relatedTweetIds.push(parentTweet.id);
    }
    updatedBookmark.extractionStatus.conversationThread = true;
    updatedBookmark.isFullyExtracted =
      updatedBookmark.extractionStatus.mainTweet &&
      updatedBookmark.extractionStatus.quotedTweets &&
      updatedBookmark.extractionStatus.conversationThread;
  } else if (error) {
    updatedBookmark.errors = updatedBookmark.errors || [];
    updatedBookmark.errors.push(error);
    updatedBookmark.isFullyExtracted = false;
  }

  updatedBookmark.lastUpdated = new Date();
  return updatedBookmark;
}

// ============================================================================
// Text Processing
// ============================================================================

/**
 * Clean tweet text by removing t.co URLs and replacing with expanded URLs
 */
export function cleanTweetText(
  text: string,
  urls: Array<{ url: string; expanded_url: string }> = []
): string {
  let cleanedText = text;

  for (const urlEntity of urls) {
    cleanedText = cleanedText.replace(urlEntity.url, urlEntity.expanded_url);
  }

  // Remove trailing media URLs (they're redundant with media field)
  cleanedText = cleanedText.replace(/\s*https:\/\/t\.co\/\w+$/g, '');

  return cleanedText.trim();
}

/**
 * Extract hashtags from tweet text
 */
export function extractHashtags(text: string): string[] {
  const hashtagRegex = /#(\w+)/g;
  const matches = text.matchAll(hashtagRegex);
  return Array.from(matches, m => m[1]);
}

/**
 * Extract mentions from tweet text
 */
export function extractMentions(text: string): string[] {
  const mentionRegex = /@(\w+)/g;
  const matches = text.matchAll(mentionRegex);
  return Array.from(matches, m => m[1]);
}

// ============================================================================
// Tweet Relationship Helpers
// ============================================================================

/**
 * Check if a tweet is a reply
 */
export function isReply(tweet: Tweet): boolean {
  return tweet.relationships.isReply && !!tweet.relationships.replyToId;
}

/**
 * Check if a tweet is a quote
 */
export function isQuote(tweet: Tweet): boolean {
  return !!tweet.relationships.quotedTweetId;
}

/**
 * Check if a tweet is a self-reply (thread continuation)
 */
export function isSelfReply(tweet: Tweet): boolean {
  return (
    tweet.relationships.isReply &&
    tweet.relationships.replyToUsername === tweet.author.username
  );
}

/**
 * Get all unique parent IDs from a list of tweets
 */
export function getUniqueParentIds(tweets: Tweet[]): string[] {
  const parentIds = new Set<string>();

  for (const tweet of tweets) {
    if (tweet.relationships.replyToId) {
      // Don't include if the parent is already in our tweets list
      const isParentInList = tweets.some(t => t.id === tweet.relationships.replyToId);
      if (!isParentInList) {
        parentIds.add(tweet.relationships.replyToId);
      }
    }
  }

  return Array.from(parentIds);
}

// ============================================================================
// Statistics Helpers
// ============================================================================

/**
 * Count media items across tweets
 */
export function countMediaItems(tweets: Tweet[]): number {
  return tweets.reduce((count, tweet) => count + tweet.media.length, 0);
}

/**
 * Group tweets by type (main, quote, reply)
 */
export function groupTweetsByType(tweets: Tweet[]): {
  main: Tweet[];
  quotes: Tweet[];
  replies: Tweet[];
} {
  const main: Tweet[] = [];
  const quotes: Tweet[] = [];
  const replies: Tweet[] = [];

  for (const tweet of tweets) {
    if (isReply(tweet)) {
      replies.push(tweet);
    } else if (isQuote(tweet)) {
      quotes.push(tweet);
    } else {
      main.push(tweet);
    }
  }

  return { main, quotes, replies };
}

// ============================================================================
// Formatting Helpers
// ============================================================================

/**
 * Format tweet for display/export
 */
export function formatTweetForExport(
  tweet: Tweet,
  parentTweet?: Tweet
): string {
  const lines: string[] = [];

  // Author line
  const verifiedBadge = tweet.author.verified ? ' [Verified]' : '';
  lines.push(`@${tweet.author.username}${verifiedBadge} (${tweet.author.displayName})`);

  // Reply context
  if (tweet.relationships.isReply && tweet.relationships.replyToUsername) {
    lines.push(`Replying to @${tweet.relationships.replyToUsername}`);
  }

  // Parent tweet context
  if (parentTweet) {
    lines.push('');
    lines.push(`--- Parent Tweet by @${parentTweet.author.username} ---`);
    lines.push(parentTweet.content.text);
    lines.push('---');
    lines.push('');
  }

  // Tweet content
  lines.push('');
  lines.push(tweet.content.text);
  lines.push('');

  // Metadata
  const date = new Date(tweet.metadata.createdAt).toLocaleString();
  lines.push(`Posted: ${date}`);
  lines.push(
    `Likes: ${tweet.metadata.likeCount} | Retweets: ${tweet.metadata.retweetCount} | Replies: ${tweet.metadata.replyCount}`
  );

  // Media
  if (tweet.media.length > 0) {
    lines.push(`Media: ${tweet.media.length} item(s)`);
    for (const m of tweet.media) {
      lines.push(`  - [${m.type}] ${m.url}`);
    }
  }

  // URL
  lines.push(`Link: ${tweet.url}`);

  return lines.join('\n');
}

/**
 * Format tweet as Markdown
 */
export function formatTweetAsMarkdown(
  tweet: Tweet,
  parentTweet?: Tweet,
  quotedTweet?: Tweet
): string {
  const lines: string[] = [];

  // Header
  const verifiedBadge = tweet.author.verified ? ' ✓' : '';
  lines.push(`## @${tweet.author.username}${verifiedBadge}`);
  lines.push(`**${tweet.author.displayName}**`);
  lines.push('');

  // Reply context
  if (parentTweet) {
    lines.push('> **Replying to:**');
    lines.push(`> @${parentTweet.author.username}: ${parentTweet.content.text.slice(0, 100)}...`);
    lines.push('');
  }

  // Tweet content
  lines.push(tweet.content.text);
  lines.push('');

  // Quoted tweet
  if (quotedTweet) {
    lines.push('> **Quoting @' + quotedTweet.author.username + ':**');
    lines.push('> ' + quotedTweet.content.text.replace(/\n/g, '\n> '));
    lines.push('');
  }

  // Media
  if (tweet.media.length > 0) {
    lines.push('**Media:**');
    for (const m of tweet.media) {
      if (m.type === 'photo') {
        lines.push(`![${m.type}](${m.url})`);
      } else {
        lines.push(`- [${m.type}](${m.url})`);
      }
    }
    lines.push('');
  }

  // Metadata
  const date = new Date(tweet.metadata.createdAt).toLocaleString();
  lines.push(`*${date}*`);
  lines.push(
    `❤️ ${tweet.metadata.likeCount} | 🔁 ${tweet.metadata.retweetCount} | 💬 ${tweet.metadata.replyCount}`
  );
  lines.push('');
  lines.push(`[View on X](${tweet.url})`);
  lines.push('');
  lines.push('---');

  return lines.join('\n');
}
