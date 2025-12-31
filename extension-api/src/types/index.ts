// Types matching the browser extension's data structures

export interface TweetRecord {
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
    createdAt: string;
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
  extractedAt: string;
  hash: string;
}

export interface BookmarkRecord {
  id: string;
  tweetId: string;
  bookmarkedAt: string;
  sortIndex?: string;
  relatedTweetIds: string[];
  isFullyExtracted: boolean;
  extractionStatus: {
    mainTweet: boolean;
    quotedTweets: boolean;
    conversationThread: boolean;
  };
  lastUpdated: string;
  errors?: string[];
}

export interface BookmarksPagePayload {
  cursor: string | null;
  terminated: boolean;
  tweets: TweetRecord[];
  quotedTweets?: TweetRecord[];
  sortIndexByTweetId: Record<string, string>;
  stats: {
    newTweetIds: number;
    newQuotedTweetIds?: number;
    totalSeenTweetIds: number;
    requestCount: number;
  };
}

export interface StatePayload {
  state: 'idle' | 'waiting_for_template' | 'running' | 'stopped' | 'done' | 'error';
  message?: string;
  cursor?: string | null;
  pages?: number;
}

export interface ProgressMeta {
  running: boolean;
  state: StatePayload['state'];
  message?: string;
  lastCursor: string | null;
  pages: number;
  updatedAt: string | null;
}

export interface BookmarkWithTweet {
  bookmark: BookmarkRecord;
  mainTweet: TweetRecord;
}

export interface BookmarkDetailResponse {
  bookmark: BookmarkRecord | null;
  mainTweet: TweetRecord;
  replyToTweet?: TweetRecord;  // Parent tweet for replies
  quotedTweets: TweetRecord[];  // Recursive quote chain (max 3 levels)
  threadTweets: TweetRecord[];
}

export interface StatsResponse {
  totalBookmarks: number;
  totalTweets: number;
  totalAuthors: number;
  extractionState?: ProgressMeta;
}

export interface UpsertResult {
  inserted: { tweets: number; bookmarks: number };
  duplicates: { tweets: number; bookmarks: number };
}

export interface ParentQueueEntry {
  parentId: string;
  status: 'pending' | 'fetched' | 'failed';
  childTweetIds: string[];
  error?: string;
  fetchedAt?: string;
}

export interface ParentResultPayload {
  parentId: string;
  tweet?: TweetRecord | null;
  error?: string;
}
