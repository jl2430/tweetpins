/**
 * Common types - keep in sync with shared/src/types.ts
 * TODO: Set up proper npm workspace to share types
 */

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

export interface Config {
  browser: {
    cdpUrl: string;
  };
  scraping: {
    limit: number;
    requestDelay: { min: number; max: number };
    maxRetries: number;
    maxQuoteDepth: number;
    maxThreadDepth: number;
  };
  storage: {
    dataDir: string;
  };
  features: {
    extractThreads: boolean;
    extractQuotedTweets: boolean;
  };
  graphql: {
    bookmarksPattern: string;
    tweetDetailPattern: string;
    responseTimeout: number;
    tweetDetailResponseTimeout: number;
    scrollDelay: number;
    maxScrollAttempts: number;
  };
  extraction: {
    saveRawResponses: boolean;
    rawResponseDir: string;
  };
  progress: {
    enabled: boolean;
    file: string;
  };
}

// Progress tracking for resumable extraction
export interface ProgressData {
  lastCursor: string | null;
  processedBookmarkIds: string[];
  pendingParentIds: Array<{
    parentId: string;
    childTweetIds: string[];
  }>;
  fetchedParentIds: string[];
  failedParentIds: string[];
  lastUpdated: Date;
  phase: 'bookmarks' | 'parents' | 'completed';
}

// Re-export GraphQL types
export * from './graphql';
