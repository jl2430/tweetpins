import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getDatabase } from '../services/database';
import type { BookmarksPagePayload, StatePayload, ParentResultPayload } from '../types';

export async function ingestRoutes(fastify: FastifyInstance) {
  const db = getDatabase();

  // POST /api/ingest/page - Receive a page of bookmarks from extension
  fastify.post<{ Body: BookmarksPagePayload }>(
    '/ingest/page',
    async (request: FastifyRequest<{ Body: BookmarksPagePayload }>, reply: FastifyReply) => {
      try {
        const payload = request.body;

        // Validate payload
        if (!payload || !Array.isArray(payload.tweets)) {
          return reply.status(400).send({
            ok: false,
            error: 'Invalid payload: tweets array required',
          });
        }

        request.log.info(`Received page with ${payload.tweets.length} tweets, cursor: ${payload.cursor}`);

        // Upsert tweets and bookmarks
        const result = await db.upsertPage(payload);

        // Update progress
        const currentProgress = await db.getProgress();
        await db.updateProgress({
          running: !payload.terminated,
          state: payload.terminated ? 'done' : 'running',
          lastCursor: payload.cursor,
          pages: currentProgress.pages + 1,
        });

        return {
          ok: true,
          inserted: result.inserted,
          duplicates: result.duplicates,
        };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to process page',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // POST /api/ingest/state - Receive state updates from extension
  fastify.post<{ Body: StatePayload }>(
    '/ingest/state',
    async (request: FastifyRequest<{ Body: StatePayload }>, reply: FastifyReply) => {
      try {
        const payload = request.body;

        if (!payload || !payload.state) {
          return reply.status(400).send({
            ok: false,
            error: 'Invalid payload: state required',
          });
        }

        request.log.info(`State update: ${payload.state} - ${payload.message || ''}`);

        await db.updateProgress({
          running: payload.state === 'running' || payload.state === 'waiting_for_template',
          state: payload.state,
          message: payload.message,
          lastCursor: payload.cursor ?? undefined,
          pages: payload.pages,
        });

        return { ok: true };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to update state',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // DELETE /api/ingest/clear - Clear all data
  fastify.delete(
    '/ingest/clear',
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        await db.clearAll();
        request.log.info('All data cleared');
        return { ok: true };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to clear data',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // ==================== Parent Queue Endpoints ====================

  // GET /api/ingest/parent-queue - Get pending parent tweet IDs
  fastify.get<{ Querystring: { limit?: string } }>(
    '/ingest/parent-queue',
    async (request: FastifyRequest<{ Querystring: { limit?: string } }>, reply: FastifyReply) => {
      try {
        const limit = parseInt(request.query.limit || '10', 10);
        const pending = await db.getPendingParents(limit);
        const stats = await db.getParentQueueStats();

        return {
          ok: true,
          pending: pending.map(p => ({
            parentId: p.parentId,
            childTweetIds: p.childTweetIds,
          })),
          stats,
        };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to get parent queue',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // POST /api/ingest/parent-result - Submit a fetched parent tweet
  fastify.post<{ Body: ParentResultPayload }>(
    '/ingest/parent-result',
    async (request: FastifyRequest<{ Body: ParentResultPayload }>, reply: FastifyReply) => {
      try {
        const payload = request.body;

        if (!payload || !payload.parentId) {
          return reply.status(400).send({
            ok: false,
            error: 'Invalid payload: parentId required',
          });
        }

        request.log.info(
          `Parent result: ${payload.parentId} - ${payload.tweet ? 'success' : payload.error || 'failed'}`,
        );

        await db.processParentResult(payload);

        return { ok: true };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to process parent result',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // POST /api/ingest/build-parent-queue - Build parent queue from existing bookmarks
  fastify.post(
    '/ingest/build-parent-queue',
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const added = await db.buildParentQueueFromBookmarks();
        request.log.info(`Built parent queue: ${added} parents added`);

        const stats = await db.getParentQueueStats();

        return {
          ok: true,
          added,
          stats,
        };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to build parent queue',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // GET /api/ingest/known-bookmarks - Get all existing bookmark tweet IDs
  // Used for incremental early stop logic
  // Matches main program: src/interceptors/bookmarksInterceptor.ts:447-452
  fastify.get(
    '/ingest/known-bookmarks',
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const ids = await db.getAllBookmarkTweetIds();
        return {
          ok: true,
          ids,
          count: ids.length,
        };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          ok: false,
          error: 'Failed to get known bookmarks',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );
}
