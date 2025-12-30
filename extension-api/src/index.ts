import Fastify from "fastify";
import cors from "@fastify/cors";
import { bookmarkRoutes } from "./routes/bookmarks";
import { statsRoutes } from "./routes/stats";
import { tweetRoutes } from "./routes/tweets";
import { ingestRoutes } from "./routes/ingest";

// Create Fastify instance with logging
const app = Fastify({
  logger: {
    level: "info",
    transport: {
      target: "pino-pretty",
      options: {
        translateTime: "HH:MM:ss Z",
        ignore: "pid,hostname",
      },
    },
  },
});

// Register CORS plugin
app.register(cors, {
  origin: [
    "http://localhost:5173", // Vite dev server
    "http://localhost:3000", // Alternative dev server
    /^chrome-extension:\/\//, // Chrome extensions
  ],
  credentials: true,
});

// Health check endpoint
app.get("/health", async () => {
  return { status: "ok", timestamp: new Date().toISOString() };
});

// Register routes
app.register(ingestRoutes, { prefix: "/api" });
app.register(bookmarkRoutes, { prefix: "/api" });
app.register(statsRoutes, { prefix: "/api" });
app.register(tweetRoutes, { prefix: "/api" });

// Global error handler
app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  reply.status(500).send({
    error: "Internal Server Error",
    message: error.message,
  });
});

// Start server
const start = async () => {
  try {
    const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3002;
    const host = process.env.HOST || "0.0.0.0";

    await app.listen({ port, host });

    console.log("");
    console.log("🔌 X-Bookmark Extension API Server");
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log(`📡 Server running at: http://localhost:${port}`);
    console.log(`💚 Health check: http://localhost:${port}/health`);
    console.log(`📊 Stats: http://localhost:${port}/api/stats`);
    console.log(`📚 Bookmarks: http://localhost:${port}/api/bookmarks`);
    console.log(`📥 Ingest: POST http://localhost:${port}/api/ingest/page`);
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.log("");
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\n\n👋 Shutting down gracefully...");
  await app.close();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\n\n👋 Shutting down gracefully...");
  await app.close();
  process.exit(0);
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});

start();
