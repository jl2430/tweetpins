import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getDatabase } from '../services/database';

interface BookmarksQuery {
  search?: string;
  limit?: string;
  offset?: string;
  sortBy?: 'bookmarkedAt' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
}

interface BookmarkParams {
  id: string;
}

export async function bookmarkRoutes(fastify: FastifyInstance) {
  const db = getDatabase();

  // GET /api/bookmarks - Get bookmarks with pagination
  fastify.get<{ Querystring: BookmarksQuery }>(
    '/bookmarks',
    async (request: FastifyRequest<{ Querystring: BookmarksQuery }>, reply: FastifyReply) => {
      try {
        const { search, limit, offset, sortBy, sortOrder } = request.query;

        const parsedLimit = limit ? Math.max(1, parseInt(limit, 10) || 50) : 50;
        const parsedOffset = offset ? Math.max(0, parseInt(offset, 10) || 0) : 0;

        const { data, total } = await db.getBookmarks({
          search,
          limit: parsedLimit,
          offset: parsedOffset,
          sortBy,
          sortOrder,
        });

        return {
          data,
          pagination: {
            total,
            limit: parsedLimit,
            offset: parsedOffset,
            hasMore: parsedOffset + data.length < total,
          },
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

        // First try to get as bookmark
        const bookmark = await db.getBookmarkDetail(id);
        if (bookmark) {
          return bookmark;
        }

        // If not a bookmark, try to get as a standalone tweet (quoted/parent tweet)
        const tweet = await db.getTweet(id);
        if (tweet) {
          // Return in same format as bookmark detail
          return {
            bookmark: null,
            mainTweet: tweet,
            quotedTweets: [],
            threadTweets: [],
          };
        }

        return reply.status(404).send({
          error: 'Tweet not found',
        });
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
