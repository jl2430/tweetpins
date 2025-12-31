/**
 * Progress Tracker
 *
 * Tracks extraction progress for resumable extraction.
 * Saves/loads progress to/from a JSON file.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { ProgressData, Config } from '../types';
import { SerializedQueue } from '../queues/parentTweetQueue';
import { logger } from './logger';

// ============================================================================
// Progress Tracker
// ============================================================================

export class ProgressTracker {
  private config: Config;
  private data: ProgressData;
  private isDirty: boolean;

  constructor(config: Config, initialData?: ProgressData) {
    this.config = config;
    this.isDirty = false;
    this.data = initialData || this.createInitialProgress();
  }

  /**
   * Create initial progress data
   */
  private createInitialProgress(): ProgressData {
    return {
      lastCursor: null,
      processedBookmarkIds: [],
      pendingParentIds: [],
      fetchedParentIds: [],
      failedParentIds: [],
      lastUpdated: new Date(),
      phase: 'bookmarks',
    };
  }

  /**
   * Load progress from file
   */
  static async load(config: Config): Promise<ProgressTracker> {
    if (!config.progress.enabled) {
      return new ProgressTracker(config);
    }

    try {
      const filePath = config.progress.file;
      const content = await fs.readFile(filePath, 'utf-8');
      const data = JSON.parse(content) as ProgressData;

      // Parse dates
      data.lastUpdated = new Date(data.lastUpdated);

      logger.info(`Loaded progress from ${filePath}`);
      logger.info(
        `  Phase: ${data.phase}, Processed: ${data.processedBookmarkIds.length} bookmarks`
      );

      return new ProgressTracker(config, data);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        logger.info('No existing progress file, starting fresh');
      } else {
        logger.warn(`Failed to load progress: ${error}`);
      }
      return new ProgressTracker(config);
    }
  }

  /**
   * Save progress to file
   */
  async save(): Promise<void> {
    if (!this.config.progress.enabled) {
      return;
    }

    try {
      this.data.lastUpdated = new Date();

      const filePath = this.config.progress.file;
      const dir = path.dirname(filePath);
      await fs.mkdir(dir, { recursive: true });

      await fs.writeFile(filePath, JSON.stringify(this.data, null, 2));
      this.isDirty = false;

      logger.debug(`Saved progress to ${filePath}`);
    } catch (error) {
      logger.error(`Failed to save progress: ${error}`);
    }
  }

  /**
   * Save progress if dirty
   */
  async saveIfDirty(): Promise<void> {
    if (this.isDirty) {
      await this.save();
    }
  }

  /**
   * Clear progress and delete file
   */
  async clear(): Promise<void> {
    this.data = this.createInitialProgress();
    this.isDirty = false;

    if (this.config.progress.enabled) {
      try {
        await fs.unlink(this.config.progress.file);
        logger.info('Cleared progress file');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          logger.warn(`Failed to delete progress file: ${error}`);
        }
      }
    }
  }

  // ============================================================================
  // Cursor Management
  // ============================================================================

  /**
   * Get the last cursor (for resuming bookmark extraction)
   */
  getLastCursor(): string | null {
    return this.data.lastCursor;
  }

  /**
   * Update the last cursor
   */
  setLastCursor(cursor: string | null): void {
    this.data.lastCursor = cursor;
    this.isDirty = true;
  }

  // ============================================================================
  // Bookmark Tracking
  // ============================================================================

  /**
   * Check if a bookmark has been processed
   */
  isBookmarkProcessed(tweetId: string): boolean {
    return this.data.processedBookmarkIds.includes(tweetId);
  }

  /**
   * Mark a bookmark as processed
   */
  markBookmarkProcessed(tweetId: string): void {
    if (!this.data.processedBookmarkIds.includes(tweetId)) {
      this.data.processedBookmarkIds.push(tweetId);
      this.isDirty = true;
    }
  }

  /**
   * Get count of processed bookmarks
   */
  getProcessedCount(): number {
    return this.data.processedBookmarkIds.length;
  }

  /**
   * Get all processed bookmark IDs (for incremental mode)
   */
  getProcessedBookmarkIds(): string[] {
    return [...this.data.processedBookmarkIds];
  }

  /**
   * Reset for incremental mode (keeps processedBookmarkIds)
   */
  resetForIncremental(): void {
    this.data.phase = 'bookmarks';
    this.data.lastCursor = null;
    this.data.pendingParentIds = [];
    this.data.fetchedParentIds = [];
    this.data.failedParentIds = [];
    this.data.lastUpdated = new Date();
    // Note: processedBookmarkIds is NOT cleared
    this.isDirty = true;
    logger.info(`Reset for incremental mode (keeping ${this.data.processedBookmarkIds.length} processed bookmark IDs)`);
  }

  // ============================================================================
  // Parent Queue Integration
  // ============================================================================

  /**
   * Update from parent queue
   */
  updateFromQueue(queue: SerializedQueue): void {
    this.data.pendingParentIds = queue.pendingParentIds;
    this.data.fetchedParentIds = queue.fetchedParentIds;
    this.data.failedParentIds = queue.failedParentIds;
    this.isDirty = true;
  }

  /**
   * Get serialized queue data for restoration
   */
  getQueueData(): SerializedQueue {
    return {
      pendingParentIds: this.data.pendingParentIds,
      fetchedParentIds: this.data.fetchedParentIds,
      failedParentIds: this.data.failedParentIds,
    };
  }

  // ============================================================================
  // Phase Management
  // ============================================================================

  /**
   * Get current phase
   */
  getPhase(): 'bookmarks' | 'parents' | 'completed' {
    return this.data.phase;
  }

  /**
   * Set current phase
   */
  setPhase(phase: 'bookmarks' | 'parents' | 'completed'): void {
    this.data.phase = phase;
    this.isDirty = true;
  }

  /**
   * Check if extraction is complete
   */
  isComplete(): boolean {
    return this.data.phase === 'completed';
  }

  /**
   * Mark extraction as complete
   */
  markComplete(): void {
    this.setPhase('completed');
  }

  // ============================================================================
  // Summary
  // ============================================================================

  /**
   * Get progress summary
   */
  getSummary(): {
    phase: string;
    processedBookmarks: number;
    pendingParents: number;
    fetchedParents: number;
    failedParents: number;
    lastUpdated: Date;
  } {
    return {
      phase: this.data.phase,
      processedBookmarks: this.data.processedBookmarkIds.length,
      pendingParents: this.data.pendingParentIds.length,
      fetchedParents: this.data.fetchedParentIds.length,
      failedParents: this.data.failedParentIds.length,
      lastUpdated: this.data.lastUpdated,
    };
  }

  /**
   * Print progress summary to console
   */
  logSummary(): void {
    const summary = this.getSummary();
    logger.info('Progress Summary:');
    logger.info(`  Phase: ${summary.phase}`);
    logger.info(`  Processed Bookmarks: ${summary.processedBookmarks}`);
    logger.info(`  Pending Parents: ${summary.pendingParents}`);
    logger.info(`  Fetched Parents: ${summary.fetchedParents}`);
    logger.info(`  Failed Parents: ${summary.failedParents}`);
    logger.info(`  Last Updated: ${summary.lastUpdated.toLocaleString()}`);
  }
}
