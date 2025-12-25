import { FastifyInstance } from 'fastify';
import { getDatabase } from '../services/database';

export async function tweetRoutes(app: FastifyInstance) {
  const db = getDatabase();

  // GET /api/tweets/:tweetId - Get single tweet detail
  app.get('/tweets/:tweetId', async (request, reply) => {
    const { tweetId } = request.params as { tweetId: string };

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
  });
}
