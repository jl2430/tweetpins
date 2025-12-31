/**
 * GraphQL Response Types for X (Twitter) API
 *
 * These types represent the structure of GraphQL responses from X's internal API.
 * Used for intercepting and parsing bookmark and tweet detail responses.
 */

// ============================================================================
// User Types
// ============================================================================

export interface UserLegacy {
  screen_name: string;
  name: string;
  profile_image_url_https: string;
  verified?: boolean;
  description?: string;
  followers_count?: number;
  friends_count?: number;
  statuses_count?: number;
}

export interface UserResult {
  __typename: 'User';
  id: string;
  rest_id: string;
  is_blue_verified: boolean;
  legacy?: UserLegacy;
  // New format fields
  core?: {
    created_at?: string;
    name: string;
    screen_name: string;
  };
  avatar?: {
    image_url: string;
  };
  professional?: {
    professional_type: string;
    category: Array<{ name: string }>;
  };
}

export interface UserCore {
  user_results: {
    result: UserResult;
  };
}

// ============================================================================
// Media Types
// ============================================================================

export interface MediaSize {
  h: number;
  w: number;
  resize: 'fit' | 'crop';
}

export interface MediaEntity {
  id_str: string;
  media_url_https: string;
  type: 'photo' | 'video' | 'animated_gif';
  url: string;
  expanded_url: string;
  display_url: string;
  sizes: {
    large: MediaSize;
    medium: MediaSize;
    small: MediaSize;
    thumb: MediaSize;
  };
}

export interface VideoVariant {
  bitrate?: number;
  content_type: string;
  url: string;
}

export interface ExtendedMediaEntity extends MediaEntity {
  video_info?: {
    aspect_ratio: [number, number];
    duration_millis?: number;
    variants: VideoVariant[];
  };
}

// ============================================================================
// Entity Types
// ============================================================================

export interface UrlEntity {
  url: string;
  expanded_url: string;
  display_url: string;
  indices: [number, number];
}

export interface UserMentionEntity {
  id_str: string;
  name: string;
  screen_name: string;
  indices: [number, number];
}

export interface HashtagEntity {
  text: string;
  indices: [number, number];
}

export interface TweetEntities {
  media?: MediaEntity[];
  urls?: UrlEntity[];
  user_mentions?: UserMentionEntity[];
  hashtags?: HashtagEntity[];
}

export interface ExtendedEntities {
  media?: ExtendedMediaEntity[];
}

// ============================================================================
// Tweet Types
// ============================================================================

export interface TweetLegacy {
  id_str: string;
  full_text: string;
  created_at: string;
  favorite_count: number;
  retweet_count: number;
  reply_count: number;
  quote_count?: number;
  bookmark_count?: number;
  view_count?: string;
  lang?: string;

  // Reply relationships
  in_reply_to_status_id_str?: string;
  in_reply_to_user_id_str?: string;
  in_reply_to_screen_name?: string;

  // Conversation
  conversation_id_str: string;

  // Entities
  entities: TweetEntities;
  extended_entities?: ExtendedEntities;

  // Flags
  is_quote_status: boolean;
  possibly_sensitive?: boolean;

  // Source (HTML with link)
  source?: string;
}

export interface TweetResult {
  __typename: 'Tweet' | 'TweetWithVisibilityResults' | 'TweetTombstone';
  rest_id: string;
  core?: UserCore;
  legacy?: TweetLegacy;

  // Quote tweet (embedded)
  is_quote_status?: boolean;
  quoted_status_result?: {
    result?: TweetResult;
  };

  // Views
  views?: {
    count?: string;
    state: string;
  };

  // Card (for links with preview)
  card?: {
    legacy: {
      name: string;
      url: string;
    };
  };

  // Note tweet (for long tweets)
  note_tweet?: {
    note_tweet_results: {
      result: {
        text: string;
      };
    };
  };
}

// Wrapper for tweets with visibility restrictions
export interface TweetWithVisibilityResults {
  __typename: 'TweetWithVisibilityResults';
  tweet: TweetResult;
  limitedActionResults?: {
    limited_actions: Array<{
      action: string;
      prompt?: string;
    }>;
  };
}

// Tombstone for deleted/unavailable tweets
export interface TweetTombstone {
  __typename: 'TweetTombstone';
  tombstone: {
    text: {
      text: string;
    };
  };
}

// ============================================================================
// Timeline Entry Types
// ============================================================================

export interface TimelineItemContent {
  itemContent?: {
    tweet_results: {
      result: TweetResult | TweetWithVisibilityResults;
    };
    tweetDisplayType?: string;
  };
  // For cursor entries
  value?: string;
  cursorType?: 'Top' | 'Bottom';
}

export interface TimelineEntry {
  entryId: string;
  sortIndex: string;
  content: TimelineItemContent;
}

export interface TimelineInstruction {
  type: string;
  entries?: TimelineEntry[];
  entry?: TimelineEntry;
  direction?: 'Top' | 'Bottom';
}

// ============================================================================
// Bookmarks Response
// ============================================================================

export interface BookmarksTimeline {
  timeline: {
    instructions: TimelineInstruction[];
    responseObjects?: {
      feedbackActions?: unknown[];
    };
  };
}

export interface BookmarksResponse {
  data: {
    bookmark_timeline_v2: BookmarksTimeline;
  };
}

// ============================================================================
// Tweet Detail Response
// ============================================================================

export interface TweetDetailInstruction {
  type: string;
  entries?: TimelineEntry[];
  entry?: TimelineEntry;
}

export interface GraphQLError {
  message: string;
  extensions?: Record<string, unknown>;
}

export interface TweetDetailResponse {
  data?: {
    tweetResult?: {
      result?: TweetResult | TweetWithVisibilityResults | TweetTombstone;
    };
    // Alternative structure for some responses
    threaded_conversation_with_injections_v2?: {
      instructions: TweetDetailInstruction[];
    };
  };
  errors?: GraphQLError[];
}

// ============================================================================
// Helper Types for Parsing
// ============================================================================

export type GraphQLEndpoint = 'Bookmarks' | 'TweetDetail' | 'unknown';

export interface ParsedTweetData {
  id: string;
  text: string;
  createdAt: string;
  author: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    isVerified: boolean;
  };
  metrics: {
    likes: number;
    retweets: number;
    replies: number;
    quotes?: number;
    bookmarks?: number;
    views?: number;
  };
  media: Array<{
    type: 'photo' | 'video' | 'gif';
    url: string;
    thumbnailUrl?: string;
  }>;
  relationships: {
    isReply: boolean;
    replyToId?: string;
    replyToUsername?: string;
    isQuote: boolean;
    quotedTweetId?: string;
    conversationId: string;
  };
  quotedTweet?: ParsedTweetData;
}

// ============================================================================
// Raw Response Storage (for debugging)
// ============================================================================

export interface RawResponseRecord {
  id: string;
  endpoint: GraphQLEndpoint;
  url: string;
  timestamp: Date;
  data: unknown;
}
