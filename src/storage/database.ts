import Datastore from 'nedb-promises';
import { Tweet, Bookmark } from '../types';
import { config } from '../config/config';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../utils/logger';

export class Database {
  private tweetsDb: Datastore<Tweet>;
  private bookmarksDb: Datastore<Bookmark>;

  constructor() {
    // 确保data目录存在
    const dataDir = path.join(process.cwd(), config.storage.dataDir);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    this.tweetsDb = Datastore.create({
      filename: path.join(dataDir, 'tweets.db'),
      autoload: true,
    });

    this.bookmarksDb = Datastore.create({
      filename: path.join(dataDir, 'bookmarks.db'),
      autoload: true,
    });
  }

  async init(): Promise<void> {
    await this.tweetsDb.ensureIndex({ fieldName: 'id', unique: true });
    await this.bookmarksDb.ensureIndex({ fieldName: 'tweetId', unique: true });
    logger.info('✓ 数据库初始化完成');
  }

  async saveTweet(tweet: Tweet): Promise<void> {
    try {
      await this.tweetsDb.update(
        { id: tweet.id },
        tweet,
        { upsert: true }
      );
    } catch (error) {
      logger.error(`Failed to save tweet ${tweet.id}: ${error}`);
      throw error;
    }
  }

  async getTweet(id: string): Promise<Tweet | null> {
    return await this.tweetsDb.findOne({ id });
  }

  async saveBookmark(bookmark: Bookmark): Promise<void> {
    try {
      await this.bookmarksDb.update(
        { tweetId: bookmark.tweetId },
        bookmark,
        { upsert: true }
      );
    } catch (error) {
      logger.error(`Failed to save bookmark for tweet ${bookmark.tweetId}: ${error}`);
      throw error;
    }
  }

  async getAllBookmarks(): Promise<Bookmark[]> {
    return await this.bookmarksDb.find({});
  }

  async getBookmarkByTweetId(tweetId: string): Promise<Bookmark | null> {
    return await this.bookmarksDb.findOne({ tweetId });
  }

  async getAllTweets(): Promise<Tweet[]> {
    return await this.tweetsDb.find({});
  }

  async getTweetCount(): Promise<number> {
    return await this.tweetsDb.count({});
  }

  async getBookmarkCount(): Promise<number> {
    return await this.bookmarksDb.count({});
  }
}
