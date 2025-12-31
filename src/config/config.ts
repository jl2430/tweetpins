import { Config } from '../types';

/**
 * Parse environment variable as integer with fallback
 */
function envInt(key: string, fallback: number): number {
  const value = process.env[key];
  if (value === undefined) return fallback;
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parse environment variable as boolean with fallback
 */
function envBool(key: string, fallback: boolean): boolean {
  const value = process.env[key];
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

/**
 * Parse environment variable as string with fallback
 */
function envStr(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

/**
 * Configuration with environment variable overrides
 *
 * Environment variables:
 *   CDP_URL              - Chrome DevTools Protocol URL (default: http://localhost:9222)
 *   DATA_DIR             - Data directory path (default: ./data)
 *   SCRAPING_LIMIT       - Bookmark extraction limit, 0 for unlimited (default: 100)
 *   REQUEST_DELAY_MIN    - Min delay between requests in ms (default: 3000)
 *   REQUEST_DELAY_MAX    - Max delay between requests in ms (default: 5000)
 *   MAX_RETRIES          - Max retry attempts (default: 2)
 *   SAVE_RAW_RESPONSES   - Save raw GraphQL responses (default: true)
 *   RESPONSE_TIMEOUT     - GraphQL response timeout in ms (default: 30000)
 */
export const config: Config = {
  browser: {
    cdpUrl: envStr('CDP_URL', 'http://localhost:9222'),
  },
  scraping: {
    limit: envInt('SCRAPING_LIMIT', 100),
    requestDelay: {
      min: envInt('REQUEST_DELAY_MIN', 3000),
      max: envInt('REQUEST_DELAY_MAX', 5000),
    },
    maxRetries: envInt('MAX_RETRIES', 2),
    maxQuoteDepth: envInt('MAX_QUOTE_DEPTH', 3),
    maxThreadDepth: envInt('MAX_THREAD_DEPTH', 5),
  },
  storage: {
    dataDir: envStr('DATA_DIR', './data'),
  },
  features: {
    extractThreads: envBool('EXTRACT_THREADS', true),
    extractQuotedTweets: envBool('EXTRACT_QUOTED_TWEETS', true),
  },
  graphql: {
    bookmarksPattern: 'Bookmarks',
    tweetDetailPattern: 'TweetDetail',
    responseTimeout: envInt('RESPONSE_TIMEOUT', 30000),
    tweetDetailResponseTimeout: envInt('TWEET_DETAIL_TIMEOUT', 12000),
    scrollDelay: envInt('SCROLL_DELAY', 8000),
    maxScrollAttempts: envInt('MAX_SCROLL_ATTEMPTS', 100),
  },
  extraction: {
    saveRawResponses: envBool('SAVE_RAW_RESPONSES', true),
    rawResponseDir: envStr('RAW_RESPONSE_DIR', './data/raw'),
  },
  progress: {
    enabled: envBool('PROGRESS_ENABLED', true),
    file: envStr('PROGRESS_FILE', './data/progress.json'),
  },
};

// Validate configuration
if (config.scraping.requestDelay.min > config.scraping.requestDelay.max) {
  console.warn('Warning: REQUEST_DELAY_MIN > REQUEST_DELAY_MAX, swapping values');
  [config.scraping.requestDelay.min, config.scraping.requestDelay.max] =
    [config.scraping.requestDelay.max, config.scraping.requestDelay.min];
}
