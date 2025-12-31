// Shared types for x-bookmark project
// Used by both extractor, API, and web frontend

export interface Tweet {
  id: string;
  url: string;
  author: {
    username: string;
    displayName: string;
    avatarUrl?: string;
    verified: boolean;
  };
  content: {
    text: string;
    html?: string;
  };
  metadata: {
    createdAt: Date;
    likeCount: number;
    retweetCount: number;
    replyCount: number;
    viewCount?: number;
    bookmarkCount?: number;
  };
  media: Array<{
    type: 'photo' | 'video' | 'gif';
    url: string;
    thumbnail?: string;
  }>;
  relationships: {
    isReply: boolean;
    replyToId?: string;
    replyToUsername?: string;
    quotedTweetId?: string;
    conversationId?: string;
  };
  extractedAt: Date;
  hash: string;
}

export interface Bookmark {
  id: string;
  tweetId: string;
  bookmarkedAt: Date;
  sortIndex?: string;
  relatedTweetIds: string[];
  isFullyExtracted: boolean;
  extractionStatus: {
    mainTweet: boolean;
    quotedTweets: boolean;
    conversationThread: boolean;
  };
  lastUpdated: Date;
  errors?: string[];
}

export interface Statistics {
  processedBookmarks: number;
  totalTweets: number;
  mainTweets: number;
  quotedTweets: number;
  parentTweets: number;
  threadTweets: number;
  mediaUrls: number;
  errors: number;
}

// API-specific response types

export interface BookmarkWithTweet {
  bookmark: Bookmark;
  mainTweet: Tweet;
}

export interface BookmarkDetail {
  bookmark: Bookmark;
  mainTweet: Tweet;
  replyToTweet?: Tweet; // The tweet that mainTweet is replying to
  quotedTweets: Tweet[];
  threadTweets: Tweet[];
}

export interface StatsResponse {
  totalBookmarks: number;
  totalTweets: number;
  totalAuthors: number;
}

export interface PaginationInfo {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface BookmarksResponse {
  data: BookmarkWithTweet[];
  pagination: PaginationInfo;
}
