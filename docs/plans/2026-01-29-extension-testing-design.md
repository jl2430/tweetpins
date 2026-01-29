# Extension Testing & Hot Reload Design

## Overview

Two capabilities for the Chrome extension development workflow:
1. **Hot Reload** - Auto-reload extension on code changes
2. **E2E Testing** - Automated tests with both mock and real x.com

## Part 1: Hot Reload

### Approach: CDP + File Watcher

Use Chrome DevTools Protocol to reload the extension when files change.

```
esbuild --watch
       │
       ▼ (file change)
chokidar watcher
       │
       ▼ (CDP command)
Chrome (--remote-debugging-port=9222)
       │
       ▼
Extension reloaded
```

**Implementation:**
- `extension/scripts/dev-server.ts` - watches `dist/` and sends CDP reload command
- Reuses existing Chrome debug setup from Playwright extractor
- Single command: `npm run dev` in extension/

**Reload strategy:**
- Background script changes → full extension reload via `chrome.runtime.reload()`
- Content/page script changes → reload active x.com tabs

## Part 2: E2E Testing

### Approach: Playwright + Route Interception

```
extension/
├── tests/
│   ├── fixtures/           # Recorded GraphQL responses
│   │   └── bookmarks-page-1.json
│   ├── helpers/
│   │   └── extension.ts    # Load extension, mock routes
│   ├── mock.spec.ts        # Tests with mocked GraphQL
│   └── live.spec.ts        # Tests with real x.com (manual)
```

**Mock Testing:**
- Playwright loads extension via `--load-extension`
- Route interception mocks `x.com/i/api/graphql/*`
- Tests verify: data parsing, storage, UI state

**Live Testing:**
- Uses existing Chrome debug session (logged into x.com)
- Runs against real bookmarks (limited scope)
- Marked as manual/CI-skip

## Commands

```bash
# Development with hot reload
cd extension && npm run dev

# Run mock tests
cd extension && npm test

# Run live tests (requires logged-in Chrome)
cd extension && npm run test:live
```

## Dependencies

- `chokidar` - file watching
- `@playwright/test` - E2E testing
- `ws` - WebSocket for CDP communication (or use playwright's CDP)
