import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { getDatabase } from '../services/database';

export async function statsRoutes(fastify: FastifyInstance) {
  const db = getDatabase();

  // GET /api/stats - Get statistics
  fastify.get('/stats', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const stats = await db.getStats();
      return stats;
    } catch (error) {
      request.log.error(error);
      reply.status(500).send({
        error: 'Failed to fetch statistics',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  });
}
