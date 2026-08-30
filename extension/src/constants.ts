/**
 * Shared Constants for TweetPins Extension
 */

// ============================================================================
// Timing Defaults
// ============================================================================

/** Default minimum delay between requests (ms) */
export const DEFAULT_DELAY_MIN_MS = 2000;

/** Default maximum delay between requests (ms) */
export const DEFAULT_DELAY_MAX_MS = 5000;

/** Default number of stagnant rounds before stopping */
export const DEFAULT_STAGNANT_LIMIT = 4;

/** Default maximum tweets to extract (0 = unlimited) */
export const DEFAULT_MAX_TWEETS = 100;

// ============================================================================
// Safety Limits
// ============================================================================

/** Maximum iterations for Phase 1 bookmarks loop */
export const MAX_ITERATIONS = 10000;

/** Maximum iterations for Phase 2 parent tweets loop */
export const MAX_PHASE2_ITERATIONS = 5000;

/** Maximum number of seen tweets to track (memory safety) */
export const MAX_SEEN_TWEETS = 100000;

// ============================================================================
// Timeouts
// ============================================================================

/** Timeout for waiting for tab to load (ms) */
export const TAB_LOAD_TIMEOUT_MS = 30000;

/** Timeout for XHR requests (ms) */
export const XHR_TIMEOUT_MS = 30000;

/** Timeout for API requests (ms) */
export const API_REQUEST_TIMEOUT_MS = 30000;

/** Timeout for waiting on pending API requests (ms) */
export const PENDING_API_TIMEOUT_MS = 10000;

// ============================================================================
// Incremental Early Stop
// ============================================================================

/** Number of consecutive known bookmarks before early stopping */
export const EARLY_STOP_THRESHOLD = 20;

/** Log progress every N iterations */
export const ITERATION_LOG_INTERVAL = 100;

// ============================================================================
// API Configuration
// ============================================================================

/** Base URL for the extension API */
export const API_BASE_URL = "http://localhost:3002/api";

/** Whether to enable local API integration */
export const ENABLE_LOCAL_API = true;

/** Whether to disable IndexedDB (use only local API) */
export const DISABLE_INDEXEDDB = true;

// ============================================================================
// IndexedDB Configuration
// ============================================================================

/** IndexedDB database name */
export const DB_NAME = "tweetpins-extension";

/** IndexedDB database version */
export const DB_VERSION = 1;

// ============================================================================
// Parent Fetch Configuration
// ============================================================================

/** Query parameter to indicate parent fetch mode */
export const PARENT_FETCH_QUERY_PARAM = "x_bookmark_parent_fetch";

/** Fallback TweetDetail query ID (may need updating if X changes API) */
export const FALLBACK_TWEET_DETAIL_QUERY_ID = "97JF30KziU00483E_8elBA";

/** Timeout for parent fetch (ms) */
export const PARENT_FETCH_TIMEOUT_MS = 30000;
