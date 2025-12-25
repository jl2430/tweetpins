import { Config } from '../types';

export const config: Config = {
  browser: {
    cdpUrl: 'http://localhost:9222',
  },
  scraping: {
    limit: 100, // 抓取前 100 条书签
    requestDelay: { min: 3000, max: 5000 }, // 3-5 秒延迟，模拟人类阅读速度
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
    scrollDelay: 8000, // 8秒延迟，等待 GraphQL 响应完全到达
    maxScrollAttempts: 100,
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
