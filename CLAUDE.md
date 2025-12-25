# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

X (Twitter) bookmark extractor using Playwright automation with **GraphQL response interception**. Connects to an already-logged-in Chrome browser via Chrome DevTools Protocol (CDP) to extract bookmarks and related tweets (quoted tweets, parent tweets for replies) and stores them in NeDB (JSON-based NoSQL database).

**Architecture**: Dual-layer extraction system:
- **Layer 1 (BookmarksInterceptor)**: Intercepts GraphQL responses when browsing the bookmarks page
- **Layer 2 (TweetDetailInterceptor)**: Fetches parent tweets for replies via secondary requests

**Current Status**: Demo version - processes first 12 bookmarks with progress tracking and raw response saving.

## Prerequisites for Running

Must start Chrome in debug mode BEFORE running the application:

```bash
# macOS
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 \
  --user-data-dir="/tmp/chrome-debug"
```

The user must be logged into X (Twitter) in this Chrome instance before running the tool.

## Build & Run Commands

```bash
# Install dependencies
npm install

# Build TypeScript
npm run build

# Run compiled version (builds first)
npm start

# Run directly with ts-node (development)
npm run dev
```

## Architecture Overview

### New GraphQL-Based Data Flow

```
Chrome (Debug Mode, port 9222)
          |
          v
    BrowserManager (Playwright CDP connection)
          |
          +---> Layer 1: BookmarksInterceptor
          |     - Navigate to /i/bookmarks
          |     - Intercept GraphQL "Bookmarks" responses
          |     - Parse JSON directly (no DOM scraping)
          |     - Extract main tweets + embedded quoted tweets
          |     - Queue parent IDs for replies
          |
          +---> Layer 2: TweetDetailInterceptor
                - Navigate to /status/{parentId}
                - Intercept GraphQL "TweetDetail" responses
                - Fetch parent tweets for reply context
          |
          v
    ProgressTracker (data/progress.json)
    ParentTweetQueue (manages pending parent IDs)
          |
          v
    Database (NeDB: tweets.db, bookmarks.db)
```

### Key Components

**src/index.ts** - Main orchestration:
- Two-phase extraction: bookmarks → parent tweets
- Progress tracking with resume capability
- Statistics tracking and error handling

**src/interceptors/bookmarksInterceptor.ts** - Layer 1:
- Uses `page.on('response')` to intercept GraphQL responses
- Filters responses where URL contains "Bookmarks"
- Parses `data.bookmark_timeline_v2.timeline.instructions`
- Handles pagination via cursor
- Saves raw JSON to `data/raw/` for debugging

**src/interceptors/tweetDetailInterceptor.ts** - Layer 2:
- Navigates to tweet detail pages
- Intercepts `TweetDetail` GraphQL responses
- Handles deleted/protected tweets gracefully

**src/parsers/graphqlParser.ts** - Core parsing logic:
- `parseBookmarksResponse()` - Extracts tweets from bookmarks response
- `parseTweetDetailResponse()` - Extracts tweet from detail response
- `extractQuotedTweets()` - Recursively extracts embedded quotes
- Transforms GraphQL `legacy` fields to Tweet interface

**src/queues/parentTweetQueue.ts** - Parent tweet management:
- Collects `in_reply_to_status_id_str` from replies
- Deduplicates and tracks fetch status
- Supports serialization for progress persistence

**src/utils/progressTracker.ts** - Resumable extraction:
- Saves/loads progress from `data/progress.json`
- Tracks: processed bookmarks, cursor position, pending parents
- Supports resuming from interruption

**src/storage/database.ts** - NeDB wrapper:
- Two databases: `tweets.db` (unique by id), `bookmarks.db` (unique by tweetId)
- Upsert pattern: updates existing or inserts new

### Data Models (src/types/)

**Tweet** (`src/types/index.ts`):
- `relationships.quotedTweetId` - ID of quoted tweet (embedded in response)
- `relationships.replyToId` - ID of parent tweet (fetched in Layer 2)
- `relationships.conversationId` - Thread root tweet ID
- `media[]` - URLs only, files not downloaded

**Bookmark** (`src/types/index.ts`):
- `relatedTweetIds[]` - Parent + quoted tweet IDs
- `extractionStatus` - Tracks success/failure
- `errors[]` - Error messages if partial extraction

**GraphQL Types** (`src/types/graphql.ts`):
- `BookmarksResponse` - Full bookmarks timeline structure
- `TweetDetailResponse` - Single tweet response structure
- `TweetResult`, `TweetLegacy`, `UserCore` - Nested types

## Configuration (src/config/config.ts)

```typescript
{
  scraping: {
    limit: 12,                    // Bookmarks to extract
    requestDelay: { min: 1000, max: 2000 },
    maxQuoteDepth: 3,             // Recursive quote depth
  },
  graphql: {
    bookmarksPattern: 'Bookmarks',
    tweetDetailPattern: 'TweetDetail',
    responseTimeout: 30000,
    scrollDelay: 2000,
    maxScrollAttempts: 50,
  },
  extraction: {
    saveRawResponses: true,       // Save raw JSON for debugging
    rawResponseDir: './data/raw',
  },
  progress: {
    enabled: true,
    file: './data/progress.json',
  },
}
```

## Key Advantages of GraphQL Interception

| Aspect | Old (DOM Scraping) | New (GraphQL Interception) |
|--------|-------------------|---------------------------|
| Stability | Fragile CSS selectors | Stable JSON structure |
| Quoted Tweets | Extra navigation | Embedded in response |
| Efficiency | One navigation per tweet | Batch extraction |
| Data Richness | Limited to visible DOM | Full API metadata |
| Debugging | Hard to inspect | Raw JSON saved |

## Viewing Extracted Data

```bash
# Raw NeDB files (newline-delimited JSON)
cat data/tweets.db
cat data/bookmarks.db

# View raw GraphQL responses
ls data/raw/

# Pretty-print with Node.js
node -e "const Datastore = require('nedb-promises'); \
  const db = Datastore.create('./data/tweets.db'); \
  db.find({}).then(docs => console.log(JSON.stringify(docs, null, 2)));"

# View progress
cat data/progress.json
```

## Resumable Extraction

The extractor supports resuming from interruption:

```bash
# If interrupted, just run again - it will resume from last position
npm start

# To start fresh (clear progress)
rm -f data/progress.json data/tweets.db data/bookmarks.db
npm start
```

Progress phases:
- `bookmarks`: Extracting bookmarks (Layer 1)
- `parents`: Fetching parent tweets (Layer 2)
- `completed`: All done

## Testing Workflow

```bash
# 1. Start Chrome in debug mode (see Prerequisites)

# 2. Run extraction
npm start

# 3. Check raw responses for debugging
ls -la data/raw/

# 4. Restart API server if using the web interface
pkill -f "tsx.*api" && sleep 2 && cd api && npm run dev &
```

## Common Issues

**"Cannot connect to Chrome"** - Chrome not running in debug mode on port 9222

**"No Bookmarks response captured"** - GraphQL endpoint pattern may have changed. Check network tab in Chrome DevTools for actual endpoint names.

**"Parent unavailable"** - Normal for deleted/protected tweets. Error logged in bookmark record.

**Stale API data** - NeDB loads data at startup. Restart API server after re-extraction.

## GraphQL Response Structure Reference

### Bookmarks Endpoint

Path: `data.bookmark_timeline_v2.timeline.instructions[].entries[]`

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
            "favorite_count": 100,
            "in_reply_to_status_id_str": "987654321"
          },
          "core": {
            "user_results": {
              "result": {
                "legacy": { "screen_name": "username" },
                "is_blue_verified": true
              }
            }
          },
          "quoted_status_result": { /* Embedded quote */ }
        }
      }
    }
  }
}
```

## File Structure

```
src/
  index.ts                    # Main orchestration (2-phase extraction)
  config/config.ts            # Configuration with GraphQL settings
  types/
    index.ts                  # Tweet, Bookmark, Config interfaces
    graphql.ts                # GraphQL response type definitions
  interceptors/
    bookmarksInterceptor.ts   # Layer 1: Bookmark extraction
    tweetDetailInterceptor.ts # Layer 2: Parent tweet fetching
    responseFilter.ts         # URL pattern matching utilities
  parsers/
    graphqlParser.ts          # GraphQL JSON to Tweet transformation
    tweetParser.ts            # Bookmark building, formatting utilities
  queues/
    parentTweetQueue.ts       # Parent tweet queue management
  utils/
    progressTracker.ts        # Progress persistence
    logger.ts                 # Winston logger
  storage/
    database.ts               # NeDB wrapper
  browser/
    browserManager.ts         # Chrome CDP connection
```
