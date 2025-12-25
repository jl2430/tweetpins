import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getDatabase } from '../services/database';

interface BookmarksQuery {
  search?: string;
  limit?: string;
  sortBy?: 'bookmarkedAt' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
}

interface BookmarkParams {
  id: string;
}

export async function bookmarkRoutes(fastify: FastifyInstance) {
  const db = getDatabase();

  // GET /api/bookmarks - Get all bookmarks with optional search
  fastify.get<{ Querystring: BookmarksQuery }>(
    '/bookmarks',
    async (request: FastifyRequest<{ Querystring: BookmarksQuery }>, reply: FastifyReply) => {
      try {
        const { search, limit, sortBy, sortOrder } = request.query;

        const bookmarks = await db.getBookmarks({
          search,
          limit: limit ? parseInt(limit, 10) : undefined,
          sortBy,
          sortOrder,
        });

        return {
          data: bookmarks,
          total: bookmarks.length,
        };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          error: 'Failed to fetch bookmarks',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );

  // GET /api/bookmarks/:id - Get single bookmark with details
  fastify.get<{ Params: BookmarkParams }>(
    '/bookmarks/:id',
    async (request: FastifyRequest<{ Params: BookmarkParams }>, reply: FastifyReply) => {
      try {
        const { id } = request.params;

        const bookmark = await db.getBookmarkDetail(id);

        if (!bookmark) {
          return reply.status(404).send({
            error: 'Bookmark not found',
          });
        }

        return bookmark;
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          error: 'Failed to fetch bookmark',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );
}
