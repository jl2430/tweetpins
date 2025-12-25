import Fastify from 'fastify';
import cors from '@fastify/cors';
import { bookmarkRoutes } from './routes/bookmarks';
import { statsRoutes } from './routes/stats';
import { tweetRoutes } from './routes/tweets';

// Create Fastify instance with logging
const app = Fastify({
  logger: {
    level: 'info',
    transport: {
      target: 'pino-pretty',
      options: {
        translateTime: 'HH:MM:ss Z',
        ignore: 'pid,hostname',
      },
    },
  },
});

// Register CORS plugin
app.register(cors, {
  origin: ['http://localhost:5173', 'http://localhost:3000'], // Allow Vite and other dev servers
  credentials: true,
});

// Health check endpoint
app.get('/health', async () => {
  return { status: 'ok', timestamp: new Date().toISOString() };
});

// Register routes
app.register(bookmarkRoutes, { prefix: '/api' });
app.register(statsRoutes, { prefix: '/api' });
app.register(tweetRoutes, { prefix: '/api' });

// Global error handler
app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  reply.status(500).send({
    error: 'Internal Server Error',
    message: error.message,
  });
});

// Start server
const start = async () => {
  try {
    const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
    const host = process.env.HOST || '0.0.0.0';

    await app.listen({ port, host });

    console.log('');
    console.log('🚀 X-Bookmark API Server');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`📡 Server running at: http://localhost:${port}`);
    console.log(`💚 Health check: http://localhost:${port}/health`);
    console.log(`📊 Stats: http://localhost:${port}/api/stats`);
    console.log(`📚 Bookmarks: http://localhost:${port}/api/bookmarks`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('');
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n\n👋 Shutting down gracefully...');
  await app.close();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n\n👋 Shutting down gracefully...');
  await app.close();
  process.exit(0);
});

start();
