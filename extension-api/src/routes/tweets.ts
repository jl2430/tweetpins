import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getDatabase } from '../services/database';

interface TweetParams {
  tweetId: string;
}

export async function tweetRoutes(fastify: FastifyInstance) {
  const db = getDatabase();

  // GET /api/tweets/:tweetId - Get single tweet detail
  fastify.get<{ Params: TweetParams }>(
    '/tweets/:tweetId',
    async (request: FastifyRequest<{ Params: TweetParams }>, reply: FastifyReply) => {
      try {
        const { tweetId } = request.params;

        const tweet = await db.getTweet(tweetId);

        if (!tweet) {
          return reply.status(404).send({
            error: 'Tweet not found',
            message: `Tweet with ID ${tweetId} does not exist in the database`,
          });
        }

        // Get quoted tweet if exists
        let quotedTweet = undefined;
        if (tweet.relationships.quotedTweetId) {
          const quoted = await db.getTweet(tweet.relationships.quotedTweetId);
          if (quoted) {
            quotedTweet = quoted;
          }
        }

        return {
          tweet,
          quotedTweet,
        };
      } catch (error) {
        request.log.error(error);
        reply.status(500).send({
          error: 'Failed to fetch tweet',
          message: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }
  );
}
