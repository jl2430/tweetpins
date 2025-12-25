import { Config } from '../types';

export const config: Config = {
  browser: {
    cdpUrl: 'http://localhost:9222',
  },
  scraping: {
    limit: 30, // 演示版处理前30条书签
    requestDelay: { min: 1000, max: 2000 },
    maxRetries: 3,
    maxQuoteDepth: 3,
    maxThreadDepth: 5,
  },
  storage: {
    dataDir: './data',
  },
  features: {
    extractThreads: true,
    extractQuotedTweets: true,
  },
  graphql: {
    bookmarksPattern: 'Bookmarks',
    tweetDetailPattern: 'TweetDetail',
    responseTimeout: 30000,
    scrollDelay: 2000,
    maxScrollAttempts: 50,
  },
  extraction: {
    saveRawResponses: true,
    rawResponseDir: './data/raw',
  },
  progress: {
    enabled: true,
    file: './data/progress.json',
  },
};
