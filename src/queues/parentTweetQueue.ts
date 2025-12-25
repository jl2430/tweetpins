/**
 * Parent Tweet Queue
 *
 * Manages a queue of parent tweet IDs that need to be fetched.
 * Tracks which parent tweets have been fetched successfully or failed.
 */

// ============================================================================
// Types
// ============================================================================

interface ParentQueueEntry {
  parentId: string;
  childTweetIds: string[];
  status: 'pending' | 'fetched' | 'failed';
  fetchedAt?: Date;
  error?: string;
}

export interface QueueStats {
  total: number;
  pending: number;
  fetched: number;
  failed: number;
}

export interface SerializedQueue {
  pendingParentIds: Array<{ parentId: string; childTweetIds: string[] }>;
  fetchedParentIds: string[];
  failedParentIds: string[];
}

// ============================================================================
// Parent Tweet Queue
// ============================================================================

export class ParentTweetQueue {
  private entries: Map<string, ParentQueueEntry>;

  constructor(initialData?: SerializedQueue) {
    this.entries = new Map();

    // Restore from serialized data if provided
    if (initialData) {
      this.restore(initialData);
    }
  }

  /**
   * Add a parent ID to the queue
   * @param parentId The ID of the parent tweet
   * @param childTweetId The ID of the child tweet (the reply)
   */
  addParentId(parentId: string, childTweetId: string): void {
    const existing = this.entries.get(parentId);

    if (existing) {
      // Add child to existing entry if not already present
      if (!existing.childTweetIds.includes(childTweetId)) {
        existing.childTweetIds.push(childTweetId);
      }
    } else {
      // Create new entry
      this.entries.set(parentId, {
        parentId,
        childTweetIds: [childTweetId],
        status: 'pending',
      });
    }
  }

  /**
   * Add multiple parent IDs at once
   */
  addParentIds(entries: Array<{ parentId: string; childTweetId: string }>): void {
    for (const entry of entries) {
      this.addParentId(entry.parentId, entry.childTweetId);
    }
  }

  /**
   * Check if there are any unfetched parent tweets
   */
  hasUnfetched(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.status === 'pending') {
        return true;
      }
    }
    return false;
  }

  /**
   * Get the next unfetched parent ID
   */
  getNextUnfetched(): string | null {
    for (const entry of this.entries.values()) {
      if (entry.status === 'pending') {
        return entry.parentId;
      }
    }
    return null;
  }

  /**
   * Get all unfetched parent IDs
   */
  getAllUnfetched(): string[] {
    const unfetched: string[] = [];
    for (const entry of this.entries.values()) {
      if (entry.status === 'pending') {
        unfetched.push(entry.parentId);
      }
    }
    return unfetched;
  }

  /**
   * Mark a parent tweet as fetched
   */
  markFetched(parentId: string, success: boolean, error?: string): void {
    const entry = this.entries.get(parentId);
    if (entry) {
      entry.status = success ? 'fetched' : 'failed';
      entry.fetchedAt = new Date();
      if (error) {
        entry.error = error;
      }
    }
  }

  /**
   * Get the child tweet IDs for a parent
   */
  getChildTweetIds(parentId: string): string[] {
    const entry = this.entries.get(parentId);
    return entry ? entry.childTweetIds : [];
  }

  /**
   * Check if a parent ID has been fetched
   */
  isFetched(parentId: string): boolean {
    const entry = this.entries.get(parentId);
    return entry?.status === 'fetched';
  }

  /**
   * Check if a parent ID exists in the queue
   */
  has(parentId: string): boolean {
    return this.entries.has(parentId);
  }

  /**
   * Get queue statistics
   */
  getStats(): QueueStats {
    let total = 0;
    let pending = 0;
    let fetched = 0;
    let failed = 0;

    for (const entry of this.entries.values()) {
      total++;
      switch (entry.status) {
        case 'pending':
          pending++;
          break;
        case 'fetched':
          fetched++;
          break;
        case 'failed':
          failed++;
          break;
      }
    }

    return { total, pending, fetched, failed };
  }

  /**
   * Get all entries with a specific status
   */
  getEntriesByStatus(status: 'pending' | 'fetched' | 'failed'): ParentQueueEntry[] {
    const entries: ParentQueueEntry[] = [];
    for (const entry of this.entries.values()) {
      if (entry.status === status) {
        entries.push(entry);
      }
    }
    return entries;
  }

  /**
   * Reset failed entries to pending for retry
   */
  resetFailed(): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.status === 'failed') {
        entry.status = 'pending';
        entry.error = undefined;
        entry.fetchedAt = undefined;
        count++;
      }
    }
    return count;
  }

  /**
   * Clear all entries
   */
  clear(): void {
    this.entries.clear();
  }

  /**
   * Serialize the queue for persistence
   */
  serialize(): SerializedQueue {
    const pendingParentIds: Array<{ parentId: string; childTweetIds: string[] }> = [];
    const fetchedParentIds: string[] = [];
    const failedParentIds: string[] = [];

    for (const entry of this.entries.values()) {
      switch (entry.status) {
        case 'pending':
          pendingParentIds.push({
            parentId: entry.parentId,
            childTweetIds: entry.childTweetIds,
          });
          break;
        case 'fetched':
          fetchedParentIds.push(entry.parentId);
          break;
        case 'failed':
          failedParentIds.push(entry.parentId);
          break;
      }
    }

    return { pendingParentIds, fetchedParentIds, failedParentIds };
  }

  /**
   * Restore queue from serialized data
   */
  restore(data: SerializedQueue): void {
    this.entries.clear();

    // Restore pending entries
    for (const item of data.pendingParentIds) {
      this.entries.set(item.parentId, {
        parentId: item.parentId,
        childTweetIds: item.childTweetIds,
        status: 'pending',
      });
    }

    // Restore fetched entries (for tracking purposes)
    for (const parentId of data.fetchedParentIds) {
      if (!this.entries.has(parentId)) {
        this.entries.set(parentId, {
          parentId,
          childTweetIds: [],
          status: 'fetched',
        });
      }
    }

    // Restore failed entries
    for (const parentId of data.failedParentIds) {
      if (!this.entries.has(parentId)) {
        this.entries.set(parentId, {
          parentId,
          childTweetIds: [],
          status: 'failed',
        });
      }
    }
  }

  /**
   * Get iterator for all entries
   */
  *[Symbol.iterator](): Iterator<ParentQueueEntry> {
    yield* this.entries.values();
  }

  /**
   * Get the total size of the queue
   */
  get size(): number {
    return this.entries.size;
  }
}
