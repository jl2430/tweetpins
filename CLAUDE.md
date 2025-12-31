# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

X (Twitter) bookmark extractor + viewer using Playwright automation with **GraphQL response interception**. Connects to an already-logged-in Chrome browser via Chrome DevTools Protocol (CDP) to extract bookmarks and stores them in NeDB.

**Three main components:**
1. **Extractor** (`src/`) - Playwright-based GraphQL interceptor
2. **API** (`api/`) - Fastify REST server reading from NeDB
3. **Web** (`web/`) - React + Vite viewer UI

**Dual-layer extraction:**
- **Layer 1 (BookmarksInterceptor)**: Intercepts GraphQL responses when browsing the bookmarks page
- **Layer 2 (TweetDetailInterceptor)**: Fetches parent tweets for replies via secondary requests

## Prerequisites

Must start Chrome in debug mode BEFORE running the application:

```bash
# macOS
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 \
  --user-data-dir="/tmp/chrome-debug"
```

User must be logged into X (Twitter) in this Chrome instance.

## Build & Run Commands

```bash
# Install dependencies (all workspaces)
npm install
cd api && npm install
cd web && npm install

# === Extractor ===
npm run extract                    # Build and run extraction (default limit)
npm run extract -- --all           # Full extraction (no limit)
npm run extract -- --limit 200     # Custom limit
npm run dev                        # Development mode with ts-node

# === Viewer (API + Web) ===
npm run dev:all                    # Start both API and Web concurrently
npm run dev:api                    # API only (http://localhost:3001)
npm run dev:web                    # Web only (http://localhost:5173)

# === Build ===
npm run build                      # Build extractor
npm run build:all                  # Build API + Web

# === Web lint ===
cd web && npm run lint
```

## Architecture

```
Chrome (Debug Mode, port 9222)
          |
          v
    BrowserManager (Playwright CDP connection)
          |
          +---> Layer 1: BookmarksInterceptor
          |     - Navigate to /i/bookmarks
          |     - Intercept GraphQL "Bookmarks" responses
          |     - Extract main tweets + embedded quoted tweets
          |     - Queue parent IDs for replies
          |
          +---> Layer 2: TweetDetailInterceptor
                - Navigate to /status/{parentId}
                - Intercept GraphQL "TweetDetail" responses
          |
          v
    Database (NeDB: data/tweets.db, data/bookmarks.db)
          |
          v
    API (Fastify, port 3001) <---> Web UI (Vite, port 5173)
```

### Key Components

**src/index.ts** - Main orchestration with two-phase extraction and progress tracking

**src/interceptors/bookmarksInterceptor.ts** - Layer 1:
- Uses `page.on('response')` to intercept GraphQL responses
- Filters responses where URL contains "Bookmarks"
- Parses `data.bookmark_timeline_v2.timeline.instructions`
- Saves raw JSON to `data/raw/` for debugging

**src/interceptors/tweetDetailInterceptor.ts** - Layer 2:
- Navigates to tweet detail pages for parent tweets
- Intercepts `TweetDetail` GraphQL responses

**src/parsers/graphqlParser.ts** - Core parsing:
- `parseBookmarksResponse()` - Extracts tweets from bookmarks response
- `parseTweetDetailResponse()` - Extracts tweet from detail response
- Transforms GraphQL `legacy` fields to Tweet interface

**src/utils/progressTracker.ts** - Resumable extraction via `data/progress.json`

**api/src/** - Fastify API reading from NeDB files

**web/src/** - React UI with TanStack Query, Tailwind CSS

### Data Models

**Tweet** (`src/types/index.ts`):
- `relationships.quotedTweetId`, `relationships.replyToId`, `relationships.conversationId`
- `media[]` - URLs only, files not downloaded

**Bookmark** (`src/types/index.ts`):
- `sortIndex` - String number from X's timeline, used to maintain bookmark order
- `relatedTweetIds[]` - Parent + quoted tweet IDs
- `extractionStatus` - Tracks success/failure

## Configuration (src/config/config.ts)

Key settings:
- `scraping.limit`: Bookmarks to extract (0 = unlimited)
- `scraping.maxQuoteDepth`: Recursive quote depth (default 3)
- `graphql.bookmarksPattern`: Pattern to match bookmarks endpoint
- `extraction.saveRawResponses`: Save raw JSON for debugging

## Viewing Extracted Data

```bash
# NeDB files (newline-delimited JSON)
cat data/tweets.db
cat data/bookmarks.db

# Pretty-print
node -e "const Datastore = require('nedb-promises'); \
  const db = Datastore.create('./data/tweets.db'); \
  db.find({}).then(docs => console.log(JSON.stringify(docs, null, 2)));"

# Resume from interruption - just run again
npm run extract

# Fresh start
rm -f data/progress.json data/tweets.db data/bookmarks.db
npm run extract
```

## Common Issues

**"Cannot connect to Chrome"** - Chrome not running in debug mode on port 9222

**"No Bookmarks response captured"** - GraphQL endpoint pattern may have changed. Check network tab in Chrome DevTools for actual endpoint names.

**"Parent unavailable"** - Normal for deleted/protected tweets

**Stale API data** - NeDB loads data at startup. Restart API server after re-extraction:
```bash
pkill -f "tsx.*api" && npm run dev:api
```

## GraphQL Response Structure

Bookmarks path: `data.bookmark_timeline_v2.timeline.instructions[].entries[]`

```json
{
  "content": {
    "itemContent": {
      "tweet_results": {
        "result": {
          "rest_id": "123456789",
          "legacy": {
            "full_text": "Tweet text...",
            "created_at": "Wed Dec 25 10:00:00 +0000 2024",
            "in_reply_to_status_id_str": "987654321"
          },
          "core": { "user_results": { "result": { "legacy": { "screen_name": "username" } } } },
          "quoted_status_result": { /* Embedded quote */ }
        }
      }
    }
  }
}
```
