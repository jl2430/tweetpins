# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

X (Twitter) bookmark extractor + viewer with **two extraction methods**:
1. **Playwright automation** - Connects to Chrome via CDP, intercepts GraphQL responses
2. **Chrome extension** (recommended) - Directly intercepts GraphQL in the browser

Both methods store data in NeDB and serve it via Fastify API + React Web UI.

## Project Structure

```
tweetpins/
├── src/                    # Playwright extractor (Method 1)
├── extension/              # Chrome extension (Method 2)
├── extension-api/          # API for extension (port 3002)
├── api/                    # API for Playwright data (port 3001)
├── web/                    # React UI (port 5173)
├── shared/                 # Shared TypeScript types
├── data/                   # Playwright extractor data (gitignored)
└── extension-data/         # Extension data (gitignored)
```

## Build & Run Commands

```bash
# Install all dependencies
npm install && cd api && npm install && cd ../web && npm install && cd ..

# === Method 1: Playwright Extractor ===
# Start Chrome in debug mode first (see Prerequisites below)
npm run extract                    # Build and run extraction
npm run extract -- --all           # Full extraction (no limit)
npm run extract -- --limit 200     # Custom limit
npm run dev                        # Development mode with ts-node

# Viewer for Playwright data:
npm run dev:all                    # API (3001) + Web (5173)
npm run dev:api                    # API only
npm run dev:web                    # Web only

# === Method 2: Chrome Extension (Recommended) ===
cd extension && npm install && npm run build   # Build extension
cd extension-api && npm install && npm run dev  # Start extension API (3002)

# Viewer for extension data:
npm run dev:ext-all                # Extension API (3002) + Web (5173)
# Or manually:
VITE_API_BASE_URL=http://localhost:3002/api npm run dev:web

# === Build ===
npm run build                      # Build extractor
npm run build:all                  # Build API + Web
cd shared && npm run build         # Build shared types

# === Lint ===
cd web && npm run lint
```

## Prerequisites (Playwright Method Only)

Start Chrome in debug mode BEFORE running extraction:

```bash
# Linux
google-chrome --remote-debugging-port=9222 --user-data-dir="/tmp/chrome-debug"

# macOS
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 --user-data-dir="/tmp/chrome-debug"

# Windows
chrome.exe --remote-debugging-port=9222 --user-data-dir="C:\temp\chrome-debug"
```

User must be logged into X (Twitter) in this Chrome instance.

## Architecture

### Playwright Method
```
Chrome (Debug Mode, port 9222)
    │
    ▼
BrowserManager (Playwright CDP)
    │
    ├─► Layer 1: BookmarksInterceptor
    │   Navigate to /i/bookmarks, intercept "Bookmarks" GraphQL
    │
    └─► Layer 2: TweetDetailInterceptor
        Navigate to /status/{id}, intercept "TweetDetail" GraphQL
    │
    ▼
data/*.db (NeDB) ◄─► api/ (port 3001) ◄─► web/ (port 5173)
```

### Extension Method
```
Chrome Extension (on x.com/i/bookmarks)
    │ HTTP POST
    ▼
extension-api/ (port 3002) ─► extension-data/*.db (NeDB)
    │ HTTP GET
    ▼
web/ (port 5173, configured for 3002)
```

## Key Components

**src/index.ts** - Main orchestration with two-phase extraction

**src/interceptors/bookmarksInterceptor.ts** - Layer 1: Intercepts GraphQL "Bookmarks" responses via `page.on('response')`

**src/interceptors/tweetDetailInterceptor.ts** - Layer 2: Fetches parent tweets for replies

**src/parsers/graphqlParser.ts** - Transforms GraphQL responses to Tweet/Bookmark models

**src/utils/progressTracker.ts** - Resumable extraction via `data/progress.json`

**extension/src/background.ts** - Service Worker with XHR interception

## Data Models (src/types/index.ts)

**Tweet**: `relationships.quotedTweetId`, `relationships.replyToId`, `media[]` (URLs only)

**Bookmark**: `sortIndex` (X's timeline order), `relatedTweetIds[]`, `extractionStatus`

## Configuration

**src/config/config.ts**:
- `scraping.limit`: Bookmarks to extract (0 = unlimited)
- `scraping.maxQuoteDepth`: Recursive quote depth (default 3)
- `extraction.saveRawResponses`: Save raw JSON to `data/raw/`

**extension/src/background.ts**:
- `maxTweets`: Max extraction count
- `API_BASE_URL`: Backend address

## Extension Development

```bash
cd extension

# Hot reload development (auto-reload on file changes)
npm run dev

# Automated testing (see extension/docs/automated-testing.md)
npm run setup           # One-time: launch Chromium and login to x.com
npm run test:extension  # Connect via CDP and test
```

### Automated Testing Setup

Chrome 137+ removed `--load-extension` flag. Solution: use Playwright's Chromium with separate login step.

```bash
# Step 1: One-time login (manual)
cd extension && npm run setup
# → Login to x.com in the browser, then close

# Step 2: Automated testing (programmatic)
npm run test:extension
# → Playwright connects via CDP, no login needed
```

**Key insight**: Launch Chromium directly (not via Playwright) for login → X.com can't detect automation → session saved → Playwright connects later via CDP.

See `extension/docs/automated-testing.md` for full details.

## Data Management

```bash
# View NeDB data (newline-delimited JSON)
cat data/tweets.db

# Resume interrupted extraction
npm run extract

# Fresh start
rm -f data/progress.json data/tweets.db data/bookmarks.db && npm run extract

# Restart API after re-extraction (NeDB loads at startup)
pkill -f "tsx.*api" && npm run dev:api
```

## Common Issues

**"Cannot connect to Chrome"** - Chrome not running in debug mode on port 9222

**"No Bookmarks response captured"** - GraphQL endpoint pattern changed; check Chrome DevTools Network tab

**"Parent unavailable"** - Normal for deleted/protected tweets

## GraphQL Response Structure

Bookmarks path: `data.bookmark_timeline_v2.timeline.instructions[].entries[]`

Tweet data nested at: `content.itemContent.tweet_results.result`
- `rest_id` - Tweet ID
- `legacy` - Main tweet data (full_text, created_at, in_reply_to_status_id_str)
- `core.user_results.result.legacy` - Author data
- `quoted_status_result` - Embedded quoted tweet
